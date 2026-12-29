<?php

namespace Tests\Feature;

use App\Models\Plan;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Billing\Services\PlanLimitService;
use Database\Seeders\PlanSeeder;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Super-admin company plan management. Covers the "— No plan —" path (removing a
 * plan), which previously did nothing because an empty plan_id failed validation.
 */
class CompanyPlanTest extends TestCase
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

    private function tenantWithPlan(): Tenant
    {
        $this->postJson('/api/v1/auth/register', [
            'company_name' => 'Acme', 'name' => 'Owner', 'email' => 'owner@acme.test',
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->assertCreated();
        $owner = User::withoutGlobalScopes()->where('email', 'owner@acme.test')->first();
        Subscription::create([
            'tenant_id' => $owner->tenant_id,
            'plan_id' => Plan::where('slug', 'enterprise')->value('id'),
            'status' => 'active',
            'current_period_start' => now(),
            'current_period_end' => now()->addMonth(),
        ]);

        return Tenant::withoutGlobalScopes()->find($owner->tenant_id);
    }

    public function test_super_admin_can_remove_a_plan_back_to_no_plan(): void
    {
        $tenant = $this->tenantWithPlan();
        $plans = app(PlanLimitService::class);
        $this->assertNotNull($plans->planFor($tenant->id)); // starts WITH a plan

        // Selecting "— No plan —" sends an empty plan_id.
        $this->actingAs($this->superAdmin(), 'api')
            ->postJson("/api/v1/admin/companies/{$tenant->uuid}/plan", ['plan_id' => ''])
            ->assertOk()
            ->assertJsonPath('data.message', 'Plan removed.');

        $this->assertNull($plans->planFor($tenant->id)); // dropped to "No plan"
    }

    public function test_super_admin_can_assign_a_plan(): void
    {
        $tenant = $this->tenantWithPlan();
        $plans = app(PlanLimitService::class);
        $growth = Plan::where('slug', 'growth')->first();

        $this->actingAs($this->superAdmin(), 'api')
            ->postJson("/api/v1/admin/companies/{$tenant->uuid}/plan", ['plan_id' => $growth->uuid])
            ->assertOk()
            ->assertJsonPath('data.message', 'Plan assigned.');

        $this->assertSame($growth->id, $plans->planFor($tenant->id)?->id);
    }

    public function test_assigned_duration_is_returned_in_the_companies_list(): void
    {
        $tenant = $this->tenantWithPlan();
        $growth = Plan::where('slug', 'growth')->first();
        $admin = $this->superAdmin();

        // Assign the plan for 6 months.
        $this->actingAs($admin, 'api')
            ->postJson("/api/v1/admin/companies/{$tenant->uuid}/plan", ['plan_id' => $growth->uuid, 'duration_months' => 6])
            ->assertOk();

        // The list must report that duration so the admin dropdown pre-selects it
        // (instead of snapping back to 1 month on refresh).
        $row = collect($this->actingAs($admin, 'api')->getJson('/api/v1/admin/companies')->json('data.companies'))
            ->firstWhere('id', $tenant->uuid);

        $this->assertNotNull($row);
        $this->assertSame(6, $row['plan_months']);
    }

    public function test_companies_without_a_plan_report_null_duration(): void
    {
        $this->tenantWithPlan();
        $admin = $this->superAdmin();
        // A brand-new tenant with no subscription.
        $this->postJson('/api/v1/auth/register', [
            'company_name' => 'NoPlan Co', 'name' => 'Nobody', 'email' => 'noplan@acme.test',
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->assertCreated();

        $row = collect($this->actingAs($admin, 'api')->getJson('/api/v1/admin/companies')->json('data.companies'))
            ->firstWhere('name', 'NoPlan Co');

        $this->assertNotNull($row);
        $this->assertNull($row['plan_months']);
    }

    public function test_assigning_an_unknown_plan_is_rejected(): void
    {
        $tenant = $this->tenantWithPlan();

        $this->actingAs($this->superAdmin(), 'api')
            ->postJson("/api/v1/admin/companies/{$tenant->uuid}/plan", ['plan_id' => 'not-a-real-uuid'])
            ->assertStatus(422)
            ->assertJsonValidationErrors('plan_id');
    }

    public function test_payments_list_includes_customer_email_and_duration(): void
    {
        $tenant = $this->tenantWithPlan();
        \App\Models\Invoice::create([
            'tenant_id' => $tenant->id,
            'number' => 'INV-TEST-1',
            'status' => 'paid',
            'subtotal_minor' => 100000,
            'tax_minor' => 18000,
            'total_minor' => 118000,
            'currency' => 'INR',
            'gateway' => 'razorpay',
            'gateway_invoice_id' => 'pay_test123',
            'meta' => [
                'customer' => ['name' => 'Jane Owner', 'email' => 'jane@acme.test'],
                'plan_name' => 'Growth',
                'billing_months' => 6,
            ],
            'issued_at' => now(),
        ]);

        $row = collect($this->actingAs($this->superAdmin(), 'api')->getJson('/api/v1/admin/payments')->json('data.payments'))
            ->firstWhere('number', 'INV-TEST-1');

        $this->assertNotNull($row);
        $this->assertSame('jane@acme.test', $row['customer_email']);
        $this->assertSame(6, $row['months']);
    }

    public function test_payments_list_falls_back_to_owner_email_when_meta_has_none(): void
    {
        $tenant = $this->tenantWithPlan();
        $owner = User::withoutGlobalScopes()->where('tenant_id', $tenant->id)->orderBy('id')->first();
        \App\Models\Invoice::create([
            'tenant_id' => $tenant->id,
            'number' => 'INV-TEST-2',
            'status' => 'paid',
            'subtotal_minor' => 0, 'tax_minor' => 0, 'total_minor' => 0,
            'currency' => 'INR', 'gateway' => 'none',
            'meta' => ['plan_name' => 'Starter'], // no customer email, no months
            'issued_at' => now(),
        ]);

        $row = collect($this->actingAs($this->superAdmin(), 'api')->getJson('/api/v1/admin/payments')->json('data.payments'))
            ->firstWhere('number', 'INV-TEST-2');

        $this->assertSame($owner->email, $row['customer_email']);
        $this->assertNull($row['months']);
    }

    public function test_super_admin_can_impersonate_a_company_owner(): void
    {
        $tenant = $this->tenantWithPlan();
        $owner = User::withoutGlobalScopes()->where('tenant_id', $tenant->id)->orderBy('id')->first();

        $res = $this->actingAs($this->superAdmin(), 'api')
            ->postJson("/api/v1/admin/companies/{$tenant->uuid}/impersonate")
            ->assertOk()
            ->assertJsonPath('data.user.email', $owner->email)
            ->assertJsonStructure(['data' => ['token', 'user', 'company']]);

        // The returned token authenticates as that owner.
        $this->withHeader('Authorization', "Bearer {$res->json('data.token')}")
            ->getJson('/api/v1/auth/me')
            ->assertOk()
            ->assertJsonPath('data.user.email', $owner->email);
    }

    public function test_non_admin_cannot_impersonate(): void
    {
        $tenant = $this->tenantWithPlan();
        $owner = User::withoutGlobalScopes()->where('tenant_id', $tenant->id)->orderBy('id')->first();

        $this->actingAs($owner, 'api')
            ->postJson("/api/v1/admin/companies/{$tenant->uuid}/impersonate")
            ->assertStatus(403);
    }
}
