<?php

namespace Tests\Feature;

use App\Models\Plan;
use Database\Seeders\PlanSeeder;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Item 1 — POST /billing/subscribe must only assign FREE plans. A paid plan has to
 * go through real checkout; it can no longer be activated here without payment.
 */
class BillingSubscribeGuardTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
        $this->seed(PlanSeeder::class);
    }

    private function ownerToken(): string
    {
        return $this->postJson('/api/v1/auth/register', [
            'company_name' => 'Acme', 'name' => 'Owner', 'email' => 'owner@acme.test',
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->json('data.token');
    }

    public function test_free_plan_is_assigned(): void
    {
        $free = Plan::where('slug', 'starter')->value('uuid');

        $this->withHeader('Authorization', 'Bearer ' . $this->ownerToken())
            ->postJson('/api/v1/billing/subscribe', ['plan_id' => $free])
            ->assertOk()
            ->assertJsonPath('data.subscription.plan.name', 'Starter');
    }

    public function test_paid_plan_is_rejected_without_payment(): void
    {
        $paid = Plan::where('slug', 'growth')->value('uuid');

        $this->withHeader('Authorization', 'Bearer ' . $this->ownerToken())
            ->postJson('/api/v1/billing/subscribe', ['plan_id' => $paid])
            ->assertStatus(422);
    }
}
