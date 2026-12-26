<?php

namespace Tests\Feature;

use App\Jobs\CancelRazorpaySubscriptionById;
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
 * Item 4 (a/b/c) — autopay must also be cancelled when a plan is removed or
 * replaced, Razorpay "already cancelled" counts as success, and one subscription
 * failing still cancels the rest. Razorpay is faked throughout.
 */
class AutopayCancelExtraTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
        $this->seed(PlanSeeder::class);
        config(['services.razorpay.key' => 'rzp_test', 'services.razorpay.secret' => 'secret']);
    }

    private function registerOwner(string $email = 'owner@acme.test'): array
    {
        $token = $this->postJson('/api/v1/auth/register', [
            'company_name' => 'Acme', 'name' => 'Owner', 'email' => $email,
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->json('data.token');

        return [$token, User::withoutGlobalScopes()->where('email', $email)->firstOrFail()];
    }

    private function sub(int $tenantId, string $gatewayId, string $status = 'active'): Subscription
    {
        return Subscription::create([
            'tenant_id' => $tenantId, 'plan_id' => Plan::query()->value('id'),
            'status' => $status, 'gateway' => 'razorpay', 'gateway_subscription_id' => $gatewayId,
        ]);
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

    // 4a ----------------------------------------------------------------------

    public function test_removing_a_plan_cancels_its_autopay(): void
    {
        Queue::fake();
        [, $owner] = $this->registerOwner();
        $this->sub($owner->tenant_id, 'sub_OLD');
        $tenant = \App\Models\Tenant::withoutGlobalScopes()->find($owner->tenant_id);

        $this->actingAs($this->superAdmin(), 'api')
            ->postJson("/api/v1/admin/companies/{$tenant->uuid}/plan", ['plan_id' => ''])
            ->assertOk();

        Queue::assertPushed(CancelRazorpaySubscriptionById::class, fn ($j) => $j->gatewaySubscriptionId === 'sub_OLD');
    }

    // 4b ----------------------------------------------------------------------

    public function test_upgrade_cancels_the_previous_mandate(): void
    {
        Queue::fake();
        [$token, $owner] = $this->registerOwner();
        $this->sub($owner->tenant_id, 'sub_OLD');
        $growth = Plan::where('slug', 'growth')->value('uuid');

        $sig = hash_hmac('sha256', 'pay_NEW|sub_NEW', 'secret');
        $this->withHeader('Authorization', "Bearer {$token}")
            ->postJson('/api/v1/billing/verify-subscription', [
                'plan_id' => $growth, 'cycle' => 'monthly',
                'billing' => ['name' => 'O', 'email' => 'o@a.test', 'phone' => '9876543210'],
                'razorpay_subscription_id' => 'sub_NEW', 'razorpay_payment_id' => 'pay_NEW', 'razorpay_signature' => $sig,
            ])->assertOk();

        Queue::assertPushed(CancelRazorpaySubscriptionById::class, fn ($j) => $j->gatewaySubscriptionId === 'sub_OLD');
    }

    // 4c ----------------------------------------------------------------------

    public function test_already_cancelled_counts_as_success(): void
    {
        Http::fake(['api.razorpay.com/*' => Http::response(['error' => ['description' => 'The subscription has already been cancelled']], 400)]);
        $this->assertTrue(app(RazorpaySubscriptionService::class)->cancelSubscription('sub_X', false));
    }

    public function test_a_transient_cancel_error_is_a_failure(): void
    {
        Http::fake(['api.razorpay.com/*' => Http::response(['error' => ['description' => 'Could not reach gateway.']], 500)]);
        $this->assertFalse(app(RazorpaySubscriptionService::class)->cancelSubscription('sub_X', false));
    }

    public function test_one_failure_still_cancels_the_rest(): void
    {
        [, $owner] = $this->registerOwner();
        $this->sub($owner->tenant_id, 'sub_OK');
        $this->sub($owner->tenant_id, 'sub_BAD');

        Http::fake([
            'api.razorpay.com/v1/subscriptions/sub_OK/cancel' => Http::response(['status' => 'cancelled'], 200),
            'api.razorpay.com/v1/subscriptions/sub_BAD/cancel' => Http::response(['error' => ['description' => 'Could not reach gateway.']], 500),
        ]);

        try {
            (new CancelTenantAutopay($owner->tenant_id))->handle(app(RazorpaySubscriptionService::class));
            $this->fail('expected a RuntimeException for the failed cancel');
        } catch (\RuntimeException $e) {
            $this->assertStringContainsString('sub_BAD', $e->getMessage());
        }

        // The healthy one was still cancelled despite the other failing.
        $this->assertSame('cancelled', Subscription::withoutGlobalScopes()->where('gateway_subscription_id', 'sub_OK')->value('status'));
    }
}
