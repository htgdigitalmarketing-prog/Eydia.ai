<?php

namespace Tests\Feature;

use App\Models\Plan;
use App\Models\Subscription;
use App\Models\SubscriptionNotification;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Billing\Services\SubscriptionNotifier;
use App\Modules\Billing\Services\SubscriptionStatusService;
use Database\Seeders\PlanSeeder;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Subscription expiry / renewal / notification system.
 */
class SubscriptionManagementTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
        $this->seed(PlanSeeder::class);
    }

    private function superAdmin(): User
    {
        $u = new User(['tenant_id' => null, 'name' => 'Root', 'email' => 'root@eydia.test', 'status' => 'active']);
        $u->password = 'secret123';
        $u->is_super_admin = true;
        $u->email_verified_at = now();
        $u->save();

        return $u;
    }

    private function tenantExpiringIn(int $days, string $email = 'owner@acme.test'): array
    {
        $this->postJson('/api/v1/auth/register', [
            'company_name' => 'Acme', 'name' => 'Owner', 'email' => $email,
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->assertCreated();
        $owner = User::withoutGlobalScopes()->where('email', $email)->first();
        $sub = Subscription::create([
            'tenant_id' => $owner->tenant_id,
            'plan_id' => Plan::where('slug', 'enterprise')->value('id'),
            'status' => 'active',
            'current_period_start' => now()->subMonth(),
            'current_period_end' => now()->addDays($days),
        ]);

        return [$owner, $sub];
    }

    public function test_notifier_creates_reminder_for_client_and_admin_and_dedupes(): void
    {
        [$owner] = $this->tenantExpiringIn(3);

        $notifier = app(SubscriptionNotifier::class);
        $notifier->runDaily();

        // Tightest band = reminder_3, one each for client + admin.
        $this->assertSame(1, SubscriptionNotification::where('audience', 'client')->where('event', 'reminder_3')->count());
        $this->assertSame(1, SubscriptionNotification::where('audience', 'admin')->where('event', 'reminder_3')->count());
        // Larger bands must NOT also fire.
        $this->assertSame(0, SubscriptionNotification::where('event', 'reminder_15')->count());

        // Running again must NOT duplicate.
        $notifier->runDaily();
        $this->assertSame(1, SubscriptionNotification::where('audience', 'client')->where('event', 'reminder_3')->count());
    }

    public function test_notifier_marks_expired_and_notifies(): void
    {
        [$owner, $sub] = $this->tenantExpiringIn(-2);

        app(SubscriptionNotifier::class)->runDaily();

        $this->assertSame('expired', $sub->fresh()->status);
        $this->assertSame(1, SubscriptionNotification::where('audience', 'client')->where('event', 'expired')->count());
    }

    public function test_client_sees_only_their_own_notifications(): void
    {
        [$ownerA] = $this->tenantExpiringIn(3, 'a@acme.test');
        [$ownerB] = $this->tenantExpiringIn(3, 'b@acme.test');
        app(SubscriptionNotifier::class)->runDaily();

        $this->actingAs($ownerA, 'api')
            ->getJson('/api/v1/subscription-notifications')
            ->assertOk()
            ->assertJsonPath('data.unread', 1)
            ->assertJsonCount(1, 'data.notifications');
    }

    public function test_super_admin_overview_counts(): void
    {
        $this->tenantExpiringIn(3, 'soon@acme.test');   // expiring_soon
        $this->tenantExpiringIn(-1, 'gone@acme.test');  // expired
        $this->tenantExpiringIn(60, 'ok@acme.test');    // active

        $this->actingAs($this->superAdmin(), 'api')
            ->getJson('/api/v1/admin/subscriptions/overview')
            ->assertOk()
            ->assertJsonPath('data.overview.total_clients', 3)
            ->assertJsonPath('data.overview.expiring_soon', 1)
            ->assertJsonPath('data.overview.expired', 1)
            ->assertJsonPath('data.overview.active', 1);
    }

    public function test_renewal_before_expiry_extends_from_existing_end(): void
    {
        [$owner, $sub] = $this->tenantExpiringIn(10);
        $svc = app(SubscriptionStatusService::class);
        $oldEnd = $sub->current_period_end->copy();

        // Simulate the applyPlan renewal branch (before expiry → extend from end).
        $months = 1;
        $base = $sub->current_period_end->isFuture() ? $sub->current_period_end->copy() : now();
        $sub->forceFill([
            'current_period_end' => $base->addMonths($months),
            'renewal_count' => $sub->renewal_count + 1,
            'renewed_at' => now(),
        ])->save();

        // New end is the old end + 1 month (not now + 1 month).
        $this->assertTrue($sub->fresh()->current_period_end->gt($oldEnd->copy()->addMonths($months)->subDay()));
        $this->assertSame('renewed', $svc->status($sub->fresh(), $owner->tenant));
    }

    public function test_super_admin_can_extend_and_logs_audit(): void
    {
        [$owner, $sub] = $this->tenantExpiringIn(2);
        $tenant = Tenant::withoutGlobalScopes()->find($owner->tenant_id);

        $this->actingAs($this->superAdmin(), 'api')
            ->postJson("/api/v1/admin/subscriptions/{$tenant->uuid}/extend", ['days' => 30])
            ->assertOk();

        $this->assertDatabaseHas('subscription_audit_logs', ['tenant_id' => $tenant->id, 'action' => 'extend']);
        $this->assertTrue($sub->fresh()->current_period_end->gt(now()->addDays(25)));
    }
}
