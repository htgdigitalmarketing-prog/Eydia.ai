<?php

namespace Tests\Feature;

use App\Models\CreditPack;
use App\Models\Plan;
use Database\Seeders\PlanSeeder;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/**
 * Item 2 — a razorpay_payment_id is redeemable once only (shared across plan and
 * credit purchases), and the paid order's amount + tenant are verified server-side
 * so a client cannot claim a pricier plan/pack than it paid for. Razorpay is faked.
 */
class BillingPaymentSecurityTest extends TestCase
{
    use RefreshDatabase;

    private int $captured = 0;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
        $this->seed(PlanSeeder::class);
        config(['services.razorpay.key' => 'rzp_test', 'services.razorpay.secret' => 'secret']);
    }

    private function fakeRazorpay(int $tenantId): void
    {
        Http::fake(function (\Illuminate\Http\Client\Request $req) use ($tenantId) {
            $url = $req->url();
            if ($req->method() === 'POST' && preg_match('#/v1/orders$#', $url)) {
                $this->captured = (int) $req['amount']; // echo the amount the server asked for
                return Http::response(['id' => 'order_test', 'amount' => $this->captured, 'currency' => 'INR'], 200);
            }
            if (str_contains($url, '/v1/orders/order_test')) {
                return Http::response([
                    'id' => 'order_test', 'amount' => $this->captured, 'amount_paid' => $this->captured,
                    'notes' => ['tenant_id' => (string) $tenantId],
                ], 200);
            }
            return Http::response([], 404);
        });
    }

    private function sign(string $orderId, string $paymentId): string
    {
        return hash_hmac('sha256', $orderId . '|' . $paymentId, 'secret');
    }

    private function billing(): array
    {
        return ['name' => 'Owner', 'email' => 'owner@acme.test', 'phone' => '9876543210'];
    }

    private function ownerToken(): array
    {
        $token = $this->postJson('/api/v1/auth/register', [
            'company_name' => 'Acme', 'name' => 'Owner', 'email' => 'owner@acme.test',
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->json('data.token');
        $tid = \App\Models\User::withoutGlobalScopes()->where('email', 'owner@acme.test')->value('tenant_id');

        return [$token, $tid];
    }

    private function orderPlan(string $token, string $planUuid): string
    {
        return $this->withHeader('Authorization', "Bearer {$token}")
            ->postJson('/api/v1/billing/order', ['plan_id' => $planUuid, 'cycle' => 'monthly', 'billing' => $this->billing()])
            ->assertOk()->json('data.order_id');
    }

    public function test_plan_payment_id_cannot_be_reused(): void
    {
        [$token, $tid] = $this->ownerToken();
        $this->fakeRazorpay($tid);
        $growth = Plan::where('slug', 'growth')->value('uuid');

        $orderId = $this->orderPlan($token, $growth);
        $verify = fn () => $this->withHeader('Authorization', "Bearer {$token}")->postJson('/api/v1/billing/verify', [
            'plan_id' => $growth, 'cycle' => 'monthly', 'billing' => $this->billing(),
            'razorpay_order_id' => $orderId, 'razorpay_payment_id' => 'pay_ONCE', 'razorpay_signature' => $this->sign($orderId, 'pay_ONCE'),
        ]);

        $verify()->assertOk();               // first use succeeds
        $verify()->assertStatus(422);        // same payment id → rejected
    }

    public function test_plan_amount_mismatch_is_rejected(): void
    {
        [$token, $tid] = $this->ownerToken();
        $this->fakeRazorpay($tid);
        $growth = Plan::where('slug', 'growth')->value('uuid');
        $enterprise = Plan::where('slug', 'enterprise')->value('uuid');

        // Pay for the cheap plan, then try to claim the pricey one.
        $orderId = $this->orderPlan($token, $growth);
        $this->withHeader('Authorization', "Bearer {$token}")->postJson('/api/v1/billing/verify', [
            'plan_id' => $enterprise, 'cycle' => 'monthly', 'billing' => $this->billing(),
            'razorpay_order_id' => $orderId, 'razorpay_payment_id' => 'pay_X', 'razorpay_signature' => $this->sign($orderId, 'pay_X'),
        ])->assertStatus(422);
    }

    public function test_credit_pack_amount_mismatch_is_rejected(): void
    {
        [$token, $tid] = $this->ownerToken();
        $this->fakeRazorpay($tid);

        $small = CreditPack::create(['name' => 'Small', 'credits' => 100, 'price' => 100, 'gst_rate' => 0, 'is_active' => true, 'sort_order' => 1]);
        $big = CreditPack::create(['name' => 'Big', 'credits' => 5000, 'price' => 5000, 'gst_rate' => 0, 'is_active' => true, 'sort_order' => 2]);

        // Order the small pack, then confirm claiming the big one.
        $orderId = $this->withHeader('Authorization', "Bearer {$token}")
            ->postJson("/api/v1/credits/packs/{$small->uuid}/order")->assertOk()->json('data.order_id');

        $this->withHeader('Authorization', "Bearer {$token}")->postJson('/api/v1/credits/packs/confirm', [
            'pack_id' => $big->uuid,
            'razorpay_order_id' => $orderId, 'razorpay_payment_id' => 'pay_P', 'razorpay_signature' => $this->sign($orderId, 'pay_P'),
        ])->assertStatus(422);
    }

    public function test_payment_id_is_shared_between_plan_and_credits(): void
    {
        [$token, $tid] = $this->ownerToken();
        $this->fakeRazorpay($tid);
        $growth = Plan::where('slug', 'growth')->value('uuid');
        $pack = CreditPack::create(['name' => 'Pack', 'credits' => 100, 'price' => 299900 / 100, 'gst_rate' => 0, 'is_active' => true, 'sort_order' => 1]);

        // Redeem pay_DUP on a plan first.
        $orderId = $this->orderPlan($token, $growth);
        $this->withHeader('Authorization', "Bearer {$token}")->postJson('/api/v1/billing/verify', [
            'plan_id' => $growth, 'cycle' => 'monthly', 'billing' => $this->billing(),
            'razorpay_order_id' => $orderId, 'razorpay_payment_id' => 'pay_DUP', 'razorpay_signature' => $this->sign($orderId, 'pay_DUP'),
        ])->assertOk();

        // The same payment id must not also buy credits (even with a matching order).
        $packOrder = $this->withHeader('Authorization', "Bearer {$token}")
            ->postJson("/api/v1/credits/packs/{$pack->uuid}/order")->assertOk()->json('data.order_id');
        $this->withHeader('Authorization', "Bearer {$token}")->postJson('/api/v1/credits/packs/confirm', [
            'pack_id' => $pack->uuid,
            'razorpay_order_id' => $packOrder, 'razorpay_payment_id' => 'pay_DUP', 'razorpay_signature' => $this->sign($packOrder, 'pay_DUP'),
        ])->assertStatus(422);
    }
}
