<?php

namespace Tests\Feature;

use App\Jobs\CancelTenantAutopay;
use App\Models\Plan;
use App\Models\Subscription;
use App\Models\User;
use App\Modules\Billing\Services\RazorpaySubscriptionService;
use Database\Seeders\PlanSeeder;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Tests\TestCase;

/**
 * Item 4 — deleting the last account (or a whole company) must stop Razorpay
 * autopay. External calls are faked; no live gateway is touched. No web-app
 * impact: the super-admin delete endpoint keeps its path/response.
 */
class TenantAutopayCancelTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
        $this->seed(PlanSeeder::class);
    }

    private function ownerWithAutopay(string $email = 'owner@acme.test'): array
    {
        $token = $this->postJson('/api/v1/auth/register', [
            'company_name' => 'Acme', 'name' => 'Owner', 'email' => $email,
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->json('data.token');

        $owner = User::withoutGlobalScopes()->where('email', $email)->firstOrFail();
        Subscription::create([
            'tenant_id' => $owner->tenant_id,
            'plan_id' => Plan::query()->value('id'),
            'status' => 'active',
            'gateway' => 'razorpay',
            'gateway_subscription_id' => 'sub_TEST123',
        ]);

        return [$token, $owner];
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

    public function test_last_member_deletion_cancels_autopay(): void
    {
        Queue::fake();
        [$token, $owner] = $this->ownerWithAutopay();
        $tenantId = $owner->tenant_id;

        $this->withHeader('Authorization', "Bearer {$token}")
            ->deleteJson('/api/v1/auth/account', ['password' => 'Password123'])
            ->assertOk();

        Queue::assertPushed(CancelTenantAutopay::class, fn ($j) => $j->tenantId === $tenantId);
    }

    public function test_deletion_with_other_members_remaining_does_not_cancel(): void
    {
        Queue::fake();
        [$token, $owner] = $this->ownerWithAutopay();

        // A second member keeps the workspace (and its autopay) alive.
        $second = new User(['tenant_id' => $owner->tenant_id, 'name' => 'Agent', 'email' => 'agent@acme.test', 'status' => 'active']);
        $second->password = 'Password123';
        $second->save();

        $this->withHeader('Authorization', "Bearer {$token}")
            ->deleteJson('/api/v1/auth/account', ['password' => 'Password123'])
            ->assertOk();

        Queue::assertNotPushed(CancelTenantAutopay::class);
    }

    public function test_super_admin_company_delete_cancels_autopay(): void
    {
        Queue::fake();
        [, $owner] = $this->ownerWithAutopay();
        $tenant = \App\Models\Tenant::withoutGlobalScopes()->find($owner->tenant_id);

        $this->actingAs($this->superAdmin(), 'api')
            ->deleteJson("/api/v1/admin/companies/{$tenant->uuid}")
            ->assertOk();

        Queue::assertPushed(CancelTenantAutopay::class, fn ($j) => $j->tenantId === $tenant->id);
    }

    public function test_job_cancels_at_razorpay_and_marks_the_subscription_cancelled(): void
    {
        config(['services.razorpay.key' => 'rzp_test', 'services.razorpay.secret' => 'secret']);
        Http::fake(['api.razorpay.com/*' => Http::response(['status' => 'cancelled'], 200)]);

        [, $owner] = $this->ownerWithAutopay();

        (new CancelTenantAutopay($owner->tenant_id))->handle(app(RazorpaySubscriptionService::class));

        Http::assertSent(fn ($req) => str_contains($req->url(), '/subscriptions/sub_TEST123/cancel'));
        $this->assertSame('cancelled', Subscription::withoutGlobalScopes()->where('tenant_id', $owner->tenant_id)->value('status'));
    }

    public function test_job_throws_so_the_queue_retries_when_razorpay_fails(): void
    {
        config(['services.razorpay.key' => 'rzp_test', 'services.razorpay.secret' => 'secret']);
        Http::fake(['api.razorpay.com/*' => Http::response(['error' => ['description' => 'down']], 500)]);

        [, $owner] = $this->ownerWithAutopay();

        $this->expectException(\RuntimeException::class);
        (new CancelTenantAutopay($owner->tenant_id))->handle(app(RazorpaySubscriptionService::class));
    }
}
