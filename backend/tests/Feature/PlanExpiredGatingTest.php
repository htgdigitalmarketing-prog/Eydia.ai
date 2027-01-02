<?php

namespace Tests\Feature;

use App\Models\GbpAutomation;
use App\Models\Plan;
use App\Models\Subscription;
use App\Models\User;
use App\Modules\Billing\Services\PlanLimitService;
use App\Modules\Gbp\Services\GbpAutomationRunner;
use Database\Seeders\PlanSeeder;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Background workers (chatbot replies, workflow automations, GBP review replies,
 * scheduled posts) run outside the HTTP `plan` middleware. Once a tenant's
 * subscription expires they must stop serving that tenant. These tests lock the
 * shared gate — PlanLimitService::hasActivePlan() — and one representative
 * worker (the GBP automation runner) so the behaviour can't silently regress.
 */
class PlanExpiredGatingTest extends TestCase
{
    use RefreshDatabase;

    private User $owner;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
        $this->seed(PlanSeeder::class);

        $this->postJson('/api/v1/auth/register', [
            'company_name' => 'Acme', 'name' => 'Owner', 'email' => 'owner@acme.test',
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->assertCreated();
        $this->owner = User::withoutGlobalScopes()->where('email', 'owner@acme.test')->first();
    }

    private function subscribe(string $status, \DateTimeInterface $end): void
    {
        Subscription::create([
            'tenant_id' => $this->owner->tenant_id,
            'plan_id' => Plan::where('slug', 'enterprise')->value('id'),
            'status' => $status,
            'current_period_start' => now()->subMonths(2),
            'current_period_end' => $end,
        ]);
    }

    public function test_has_active_plan_reflects_expiry(): void
    {
        $plans = app(PlanLimitService::class);

        // No subscription yet → no active plan.
        $this->assertFalse($plans->hasActivePlan($this->owner->tenant_id));

        // Active, not yet ended → active.
        $this->subscribe('active', now()->addMonth());
        $this->assertTrue($plans->hasActivePlan($this->owner->tenant_id));
    }

    public function test_expired_subscription_is_not_active(): void
    {
        // Marked active but the period already ended → treated as expired.
        $this->subscribe('active', now()->subDay());
        $this->assertFalse(app(PlanLimitService::class)->hasActivePlan($this->owner->tenant_id));
    }

    public function test_gbp_automation_runner_skips_expired_tenant(): void
    {
        $this->subscribe('active', now()->subDay()); // expired
        $automation = GbpAutomation::create([
            'tenant_id' => $this->owner->tenant_id,
            'auto_review_replies' => true,
            'auto_posts' => true,
        ]);

        $result = app(GbpAutomationRunner::class)->run($automation);

        $this->assertSame('plan_expired', $result['skipped']);
        $this->assertSame(0, $result['replies']);
        $this->assertSame(0, $result['posts']);
    }

    public function test_gbp_automation_runner_runs_for_active_tenant(): void
    {
        $this->subscribe('active', now()->addMonth()); // active
        $automation = GbpAutomation::create([
            'tenant_id' => $this->owner->tenant_id,
            'auto_review_replies' => true,
            'auto_posts' => true,
        ]);

        $result = app(GbpAutomationRunner::class)->run($automation);

        // Not blocked by the plan gate (it may still skip for a missing AI
        // provider, but never for 'plan_expired').
        $this->assertNotSame('plan_expired', $result['skipped']);
    }
}
