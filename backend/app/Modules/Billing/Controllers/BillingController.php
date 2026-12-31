<?php

namespace App\Modules\Billing\Controllers;

use App\Http\Controllers\Controller;
use App\Models\Invoice;
use App\Models\InvoiceSetting;
use App\Models\Plan;
use App\Models\Subscription;
use App\Models\Wallet;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

/**
 * Read-side billing for a tenant: current plan/subscription, wallet balance and
 * ledger, available plans, and invoice history. Plan changes are recorded here;
 * real payment capture is delegated to a gateway (Razorpay/Stripe) as a
 * follow-up — this module never moves real money on its own.
 */
class BillingController extends Controller
{
    public function overview(Request $request): JsonResponse
    {
        $this->authorize('billing.view');

        $tenant = $request->user()->tenant;
        $subscription = Subscription::with('plan')->latest('id')->first();
        $wallet = $this->walletFor($request);

        $renewal = null;
        if ($subscription) {
            $svc = app(\App\Modules\Billing\Services\SubscriptionStatusService::class);
            $status = $svc->status($subscription, $tenant);
            $renewal = [
                'status' => $status,
                'expiry_date' => $subscription->current_period_end?->toDateString(),
                'remaining_days' => $svc->remainingDays($subscription),
                'renewal_amount' => $svc->renewalAmount($subscription),
                'billing_cycle' => $svc->cycleLabel($subscription),
                'needs_renewal' => in_array($status, ['expiring_soon', 'expired'], true),
            ];
        }

        return $this->ok([
            'subscription' => $subscription ? $this->subscriptionArray($subscription) : null,
            'renewal' => $renewal,
            'wallet' => $this->walletArray($wallet),
            'tenant' => [
                'status' => $tenant?->status,
                'trial_ends_at' => $tenant?->trial_ends_at?->toIso8601String(),
            ],
        ]);
    }

    public function plans(): JsonResponse
    {
        $this->authorize('billing.view');

        $plans = Plan::where('is_active', true)
            ->where('is_public', true)
            ->orderBy('price')
            ->orderBy('sort_order')
            ->get();

        // Live per-cycle discounts (admin-set), keyed by cycle, only for the
        // cycles the admin has enabled. Drives the "Save X%" labels + which
        // cycles the client sees, so they always match the admin settings.
        $cycleDiscounts = [];
        foreach (\App\Models\BillingSetting::current()->cyclesToShow() as $cycle) {
            $cycleDiscounts[$cycle] = (int) round(\App\Support\BillingCycle::discount($cycle) * 100);
        }

        return $this->ok([
            'plans' => $plans->map(fn (Plan $p) => array_merge($this->planArray($p), [
                'cycle_prices' => \App\Support\BillingCycle::displayFor((float) $p->price),
            ])),
            'offer' => \App\Support\BillingCycle::offerInfo(),
            'gst_rate' => (int) InvoiceSetting::current()->gst_rate,
            'cycle_discounts' => $cycleDiscounts,
        ]);
    }

    /**
     * Live price preview for a plan + cycle (+ optional coupon). The pricing page
     * calls this to show the final payable amount and validate a coupon code.
     */
    public function quote(Request $request): JsonResponse
    {
        $this->authorize('billing.view');

        $data = $request->validate([
            'plan_id' => ['required', 'string', 'exists:plans,uuid'],
            'cycle' => ['sometimes', 'string'],
            'coupon' => ['sometimes', 'nullable', 'string', 'max:40'],
        ]);
        $cycle = \App\Support\BillingCycle::normalize($data['cycle'] ?? null);
        $plan = Plan::where('uuid', $data['plan_id'])->where('is_active', true)->firstOrFail();

        $list = \App\Support\BillingCycle::listPrice((float) $plan->price, $cycle);
        $cyclePrice = \App\Support\BillingCycle::price((float) $plan->price, $cycle);
        $eval = app(\App\Modules\Billing\Services\CouponService::class)
            ->evaluate($data['coupon'] ?? null, $cyclePrice, $cycle);
        $g = \App\Support\Gst::inclusivePaise($eval['final'], $this->planGstRate($plan));

        return $this->ok([
            'cycle' => $cycle,
            'list_price' => $list,
            'cycle_price' => $cyclePrice,
            'cycle_discount_percent' => (int) round(\App\Support\BillingCycle::discount($cycle) * 100),
            'coupon' => $eval['coupon'] ? ['code' => $eval['coupon']->code, 'discount' => $eval['discount']] : null,
            'coupon_error' => $eval['error'],
            'payable' => $eval['final'],   // rupees, GST-inclusive
            'subtotal_minor' => $g['base'],
            'tax_minor' => $g['tax'],
            'total_minor' => $g['total'],
            'gst_rate' => $g['rate'],
        ]);
    }

    public function wallet(Request $request): JsonResponse
    {
        $this->authorize('billing.view');

        $wallet = $this->walletFor($request);
        $transactions = $wallet
            ? $wallet->transactions()->orderByDesc('id')->limit(50)->get()
            : collect();

        return $this->ok([
            'wallet' => $this->walletArray($wallet),
            'transactions' => $transactions->map(fn ($t) => [
                'id' => $t->uuid,
                'type' => $t->type,
                'amount' => $this->money($t->amount_minor),
                'amount_minor' => $t->amount_minor,
                'balance_after' => $this->money($t->balance_after_minor),
                'description' => $t->description,
                'created_at' => $t->created_at?->toIso8601String(),
            ]),
        ]);
    }

    public function invoices(Request $request): JsonResponse
    {
        $this->authorize('billing.view');

        $invoices = Invoice::orderByDesc('issued_at')
            ->orderByDesc('id')
            ->paginate($request->integer('per_page', 25));

        return $this->ok([
            'invoices' => $invoices->getCollection()->map(fn (Invoice $inv) => $this->invoiceArray($inv)),
            'meta' => [
                'current_page' => $invoices->currentPage(),
                'last_page' => $invoices->lastPage(),
                'total' => $invoices->total(),
            ],
        ]);
    }

    /**
     * Assign / change the tenant's plan. Records the subscription against the
     * chosen plan; payment capture (if the plan is paid) is handled by the
     * gateway integration and is intentionally out of scope here.
     */
    public function subscribe(Request $request): JsonResponse
    {
        $this->authorize('billing.manage');

        $data = $request->validate([
            'plan_id' => ['required', 'string', 'exists:plans,uuid'],
        ]);

        $plan = Plan::where('uuid', $data['plan_id'])->where('is_active', true)->firstOrFail();

        // This endpoint only assigns FREE plans. A paid plan must go through
        // checkout (createOrder → verifyPayment, or subscribeAuto) so the payment is
        // actually captured — never activate a paid plan here without payment.
        if ((float) $plan->price > 0) {
            return $this->fail('This plan requires payment. Please complete checkout to activate it.', [], 422);
        }

        $subscription = $this->applyPlan($plan, $request->user()->tenant_id);

        return $this->ok(['subscription' => $this->subscriptionArray($subscription)]);
    }

    /**
     * Start a checkout. Free plans are assigned immediately. Paid plans create a
     * Razorpay order and return the details the frontend needs to open checkout.
     */
    public function createOrder(Request $request): JsonResponse
    {
        $this->authorize('billing.manage');

        $data = $request->validate(array_merge(
            ['plan_id' => ['required', 'string', 'exists:plans,uuid'], 'cycle' => ['sometimes', 'string']],
            $this->billingRules(),
        ));
        $cycle = \App\Support\BillingCycle::normalize($data['cycle'] ?? null);

        $plan = Plan::where('uuid', $data['plan_id'])->where('is_active', true)->firstOrFail();
        [$base, $rate, $tax, $total] = $this->amounts($plan, $cycle, $data['coupon'] ?? null);

        // Free plan (or a coupon that zeroes it) — assign and invoice (₹0) now.
        if ($total <= 0) {
            $this->redeemCouponIfAny($data['coupon'] ?? null, $plan, $cycle);
            $subscription = $this->applyPlan($plan, $request->user()->tenant_id, $cycle);
            $invoice = $this->generateInvoice($subscription, $plan, $data['billing'], $base, $rate, $tax, $total, 'free', null, $cycle);
            return $this->ok([
                'free' => true,
                'subscription' => $this->subscriptionArray($subscription),
                'invoice' => $this->invoiceArray($invoice),
            ]);
        }

        $key = config('services.razorpay.key');
        $secret = config('services.razorpay.secret');
        if (! $key || ! $secret) {
            Log::warning('billing.order: Razorpay not configured');
            return $this->fail('Online payments are not configured. Please contact support.', [], 503);
        }

        Log::info('billing.order: creating Razorpay order', ['plan' => $plan->name, 'total_paise' => $total, 'tenant' => $request->user()->tenant_id]);

        $response = \Illuminate\Support\Facades\Http::withBasicAuth($key, $secret)
            ->acceptJson()
            ->post('https://api.razorpay.com/v1/orders', [
                'amount' => $total, // paise, incl GST
                'currency' => $plan->currency ?: 'INR',
                'receipt' => 'plan_' . $plan->uuid . '_' . now()->timestamp,
                'notes' => ['plan' => $plan->name, 'tenant_id' => (string) $request->user()->tenant_id, 'cycle' => $cycle],
            ]);

        if ($response->failed()) {
            $msg = data_get($response->json(), 'error.description', 'Could not create the payment order.');
            Log::warning('billing.order: Razorpay failed', ['error' => $msg]);
            return $this->fail('Razorpay: ' . $msg, [], 502);
        }

        Log::info('billing.order: order created', ['order_id' => $response->json('id')]);

        return $this->ok([
            'free' => false,
            'order_id' => $response->json('id'),
            'amount' => $total,
            'subtotal' => $base,
            'tax' => $tax,
            'gst_rate' => $rate,
            'cycle' => $cycle,
            'currency' => $plan->currency ?: 'INR',
            'key_id' => $key,
            'plan' => $this->planArray($plan),
        ]);
    }

    /**
     * Start AUTOPAY: create a Razorpay subscription the customer authorises once,
     * then Razorpay auto-charges every cycle. Returns the subscription id the
     * frontend opens in Razorpay checkout.
     */
    public function subscribeAuto(Request $request, \App\Modules\Billing\Services\RazorpaySubscriptionService $razor): JsonResponse
    {
        $this->authorize('billing.manage');

        $data = $request->validate(array_merge(
            ['plan_id' => ['required', 'string', 'exists:plans,uuid'], 'cycle' => ['sometimes', 'string']],
            $this->billingRules(),
        ));
        $cycle = \App\Support\BillingCycle::normalize($data['cycle'] ?? null);
        $plan = Plan::where('uuid', $data['plan_id'])->where('is_active', true)->firstOrFail();

        [$base, $rate, $tax, $total] = $this->amounts($plan, $cycle, $data['coupon'] ?? null);
        if ($total <= 0) {
            // Free plan (or coupon that zeroes it) — no mandate needed.
            $this->redeemCouponIfAny($data['coupon'] ?? null, $plan, $cycle);
            $subscription = $this->applyPlan($plan, $request->user()->tenant_id, $cycle);
            $this->generateInvoice($subscription, $plan, $data['billing'], $base, $rate, $tax, $total, 'free', null, $cycle);

            return $this->ok(['free' => true, 'subscription' => $this->subscriptionArray($subscription)]);
        }

        $sub = $razor->createSubscription($plan, $cycle, $request->user()->tenant_id, $data['billing']);
        if (! $sub) {
            return $this->fail($razor->getLastError() ?? 'Could not start autopay.', [], 502);
        }

        return $this->ok([
            'free' => false,
            'autopay' => true,
            'subscription_id' => $sub['id'],
            'short_url' => $sub['short_url'],
            'key_id' => config('services.razorpay.key'),
            'amount' => $total,
            'cycle' => $cycle,
            'plan' => $this->planArray($plan),
        ]);
    }

    /**
     * Confirm autopay after the customer authorised the mandate. Verifies the
     * Razorpay signature (payment_id|subscription_id), activates the plan and
     * links the subscription so renewals via webhook keep it active.
     */
    public function verifySubscription(Request $request, \App\Modules\Billing\Services\RazorpaySubscriptionService $razor): JsonResponse
    {
        $this->authorize('billing.manage');

        $data = $request->validate(array_merge([
            'plan_id' => ['required', 'string', 'exists:plans,uuid'],
            'cycle' => ['sometimes', 'string'],
            'razorpay_subscription_id' => ['required', 'string'],
            'razorpay_payment_id' => ['required', 'string'],
            'razorpay_signature' => ['required', 'string'],
        ], $this->billingRules()));
        $cycle = \App\Support\BillingCycle::normalize($data['cycle'] ?? null);

        if (! $razor->verifySignature($data['razorpay_subscription_id'], $data['razorpay_payment_id'], $data['razorpay_signature'])) {
            Log::warning('billing.verifySubscription: signature mismatch', ['sub' => $data['razorpay_subscription_id']]);

            return $this->fail('Autopay verification failed. If money was deducted it will be refunded automatically.', [], 422);
        }

        $plan = Plan::where('uuid', $data['plan_id'])->where('is_active', true)->firstOrFail();
        [$base, $rate, $tax, $total] = $this->amounts($plan, $cycle, $data['coupon'] ?? null);

        // One payment can be redeemed once only (shared with plan + credit purchases).
        if (! \App\Models\ProcessedPayment::claim($data['razorpay_payment_id'], 'autopay', $plan->uuid, $request->user()->tenant_id, $total)) {
            return $this->fail('This payment has already been used.', [], 422);
        }

        $this->redeemCouponIfAny($data['coupon'] ?? null, $plan, $cycle);

        // Capture the mandate being replaced BEFORE applyPlan overwrites it, so we
        // can cancel the old autopay once the new one is verified (upgrade/switch).
        $oldGatewayId = Subscription::latest('id')->first()?->gateway_subscription_id;

        $subscription = $this->applyPlan($plan, $request->user()->tenant_id, $cycle, [
            'gateway' => 'razorpay',
            'gateway_subscription_id' => $data['razorpay_subscription_id'],
        ]);
        $invoice = $this->generateInvoice($subscription, $plan, $data['billing'], $base, $rate, $tax, $total, 'paid', $data['razorpay_payment_id'], $cycle);

        // New mandate is live → cancel the old one so it stops charging in parallel.
        if ($oldGatewayId && $oldGatewayId !== $data['razorpay_subscription_id']) {
            \App\Jobs\CancelRazorpaySubscriptionById::dispatch($oldGatewayId);
        }

        Log::info('billing.verifySubscription: autopay active', ['plan' => $plan->name, 'sub' => $data['razorpay_subscription_id']]);

        return $this->ok([
            'subscription' => $this->subscriptionArray($subscription),
            'invoice' => $this->invoiceArray($invoice),
        ]);
    }

    /**
     * Verify a completed Razorpay payment and, on success, assign the plan to the
     * tenant. Signature = HMAC-SHA256(order_id|payment_id, secret).
     */
    public function verifyPayment(Request $request): JsonResponse
    {
        $this->authorize('billing.manage');

        $data = $request->validate(array_merge([
            'plan_id' => ['required', 'string', 'exists:plans,uuid'],
            'cycle' => ['sometimes', 'string'],
            'razorpay_order_id' => ['required', 'string'],
            'razorpay_payment_id' => ['required', 'string'],
            'razorpay_signature' => ['required', 'string'],
        ], $this->billingRules()));
        $cycle = \App\Support\BillingCycle::normalize($data['cycle'] ?? null);

        $secret = config('services.razorpay.secret');
        $expected = hash_hmac('sha256', $data['razorpay_order_id'] . '|' . $data['razorpay_payment_id'], (string) $secret);

        if (! hash_equals($expected, $data['razorpay_signature'])) {
            Log::warning('billing.verify: signature mismatch', ['order_id' => $data['razorpay_order_id']]);
            return $this->fail('Payment verification failed. If money was deducted it will be refunded automatically.', [], 422);
        }

        Log::info('billing.verify: signature valid, applying plan', ['payment_id' => $data['razorpay_payment_id'], 'tenant' => $request->user()->tenant_id]);

        $tenantId = $request->user()->tenant_id;
        $plan = Plan::where('uuid', $data['plan_id'])->where('is_active', true)->firstOrFail();
        [$base, $rate, $tax, $total] = $this->amounts($plan, $cycle, $data['coupon'] ?? null);

        // The client can send any plan_id after paying — make sure the order it paid
        // was created for THIS tenant and for exactly this amount.
        if ($err = app(\App\Modules\Billing\Services\PaymentGuard::class)->orderMismatch($data['razorpay_order_id'], $total, $tenantId)) {
            return $this->fail($err, [], 422);
        }
        // One payment can be redeemed once only (shared with credit top-ups).
        if (! \App\Models\ProcessedPayment::claim($data['razorpay_payment_id'], 'plan', $plan->uuid, $tenantId, $total)) {
            return $this->fail('This payment has already been used.', [], 422);
        }

        $this->redeemCouponIfAny($data['coupon'] ?? null, $plan, $cycle);
        $subscription = $this->applyPlan($plan, $tenantId, $cycle);
        $invoice = $this->generateInvoice($subscription, $plan, $data['billing'], $base, $rate, $tax, $total, 'paid', $data['razorpay_payment_id'], $cycle);

        Log::info('billing.verify: plan activated', ['plan' => $plan->name, 'subscription_id' => $subscription->id]);

        return $this->ok([
            'message' => 'Payment successful — your plan is now active.',
            'subscription' => $this->subscriptionArray($subscription),
            'invoice' => $this->invoiceArray($invoice),
        ]);
    }

    /** Validation rules for the customer billing details block. */
    private function billingRules(): array
    {
        return [
            'coupon' => ['sometimes', 'nullable', 'string', 'max:40'],
            'billing' => ['required', 'array'],
            'billing.name' => ['required', 'string', 'max:255'],
            'billing.email' => ['required', 'email', 'max:255'],
            'billing.phone' => ['required', 'string', 'max:32'],
            // Billing address and GSTIN are optional — a customer can pay without
            // them (they can still be added later for a GST invoice).
            'billing.address' => ['nullable', 'string', 'max:1000'],
            'billing.gstin' => ['nullable', 'string', 'max:20'],
        ];
    }

    /** @return array{0:int,1:int,2:int,3:int} [base, gstRate, tax, total] in paise. */
    private function amounts(Plan $plan, ?string $cycle = null, ?string $couponCode = null): array
    {
        // Plan price is GST-INCLUSIVE — the displayed price is what the customer
        // pays; the base/GST split is derived from it. A longer cycle multiplies
        // the monthly price and applies its (backend-managed) discount; a valid
        // coupon then discounts further on top.
        $price = $cycle ? \App\Support\BillingCycle::price((float) $plan->price, $cycle) : (float) $plan->price;

        if ($couponCode) {
            $eval = app(\App\Modules\Billing\Services\CouponService::class)
                ->evaluate($couponCode, $price, \App\Support\BillingCycle::normalize($cycle));
            $price = $eval['final']; // invalid coupon → price unchanged (safe)
        }

        $g = \App\Support\Gst::inclusivePaise($price, $this->planGstRate($plan));

        return [$g['base'], $g['rate'], $g['tax'], $g['total']];
    }

    /** Per-plan GST rate when set, otherwise the platform default. */
    private function planGstRate(Plan $plan): int
    {
        return $plan->gst_rate !== null ? (int) $plan->gst_rate : (int) InvoiceSetting::current()->gst_rate;
    }

    /** Mark a coupon used once a payment actually succeeded (best-effort). */
    private function redeemCouponIfAny(?string $couponCode, Plan $plan, ?string $cycle): void
    {
        if (! $couponCode) {
            return;
        }
        try {
            $normalized = \App\Support\BillingCycle::normalize($cycle);
            $price = \App\Support\BillingCycle::price((float) $plan->price, $normalized);
            $svc = app(\App\Modules\Billing\Services\CouponService::class);
            $eval = $svc->evaluate($couponCode, $price, $normalized);
            if ($eval['coupon'] && ! $eval['error']) {
                $svc->redeem($eval['coupon']);
            }
        } catch (\Throwable $e) {
            Log::warning('billing.coupon.redeem failed: ' . $e->getMessage());
        }
    }

    /** Create a paid/free invoice snapshotting seller + customer + GST. */
    private function generateInvoice(Subscription $subscription, Plan $plan, array $billing, int $base, int $rate, int $tax, int $total, string $status, ?string $paymentId, ?string $cycle = null): Invoice
    {
        $seller = InvoiceSetting::current();
        $number = $this->nextInvoiceNumber($seller->invoice_prefix ?: 'INV');

        // The REAL purchased duration drives the receipt wording, not the plan's
        // base billing_period (a monthly-priced plan bought for 6 months must read
        // "6 months", never "monthly"). Fall back to the plan period when no cycle.
        $months = $cycle
            ? \App\Support\BillingCycle::months($cycle)
            : ($plan->billing_period === 'yearly' ? 12 : 1);
        $durationLabel = $this->durationLabel($months);

        return Invoice::create([
            'tenant_id' => $subscription->tenant_id,
            'subscription_id' => $subscription->id,
            'number' => $number,
            'status' => $status === 'free' ? 'paid' : $status,
            'subtotal_minor' => $base,
            'tax_minor' => $tax,
            'total_minor' => $total,
            'currency' => $plan->currency ?: 'INR',
            'gateway' => $status === 'free' ? 'none' : 'razorpay',
            'gateway_invoice_id' => $paymentId,
            'line_items' => [[
                'description' => $plan->name . ' plan (' . $durationLabel . ')',
                'amount_minor' => $base,
            ]],
            'meta' => [
                'seller' => $seller->snapshot(),
                'customer' => [
                    'name' => $billing['name'],
                    'email' => $billing['email'],
                    'phone' => $billing['phone'],
                    'address' => $billing['address'] ?? null,
                    'gstin' => $billing['gstin'] ?? null,
                ],
                'gst_rate' => $rate,
                'plan_name' => $plan->name,
                'billing_period' => $durationLabel,
                'billing_months' => $months,
                'period_start' => $subscription->current_period_start?->toDateString(),
                'period_end' => $subscription->current_period_end?->toDateString(),
            ],
            'issued_at' => now(),
            'paid_at' => now(),
        ]);
    }

    /** "1 month" / "6 months" / "1 year" / "2 years" from a month count. */
    private function durationLabel(int $months): string
    {
        if ($months % 12 === 0) {
            $y = intdiv($months, 12);

            return $y === 1 ? '1 year' : "{$y} years";
        }

        return $months === 1 ? '1 month' : "{$months} months";
    }

    /** Sequential, human-readable invoice number: PREFIX-YYYY-000123. */
    private function nextInvoiceNumber(string $prefix): string
    {
        $year = now()->format('Y');
        $count = Invoice::withoutGlobalScopes()->whereYear('created_at', $year)->count() + 1;
        return sprintf('%s-%s-%06d', $prefix, $year, $count);
    }

    /** Create or update the tenant's subscription to point at the given plan. */
    private function applyPlan(Plan $plan, int $tenantId, ?string $cycle = null, array $gateway = []): Subscription
    {
        $months = $cycle ? \App\Support\BillingCycle::months($cycle) : ($plan->billing_period === 'yearly' ? 12 : 1);

        $existing = Subscription::latest('id')->first();

        // Treat this as a RENEWAL when there is a prior paid/active period. If the
        // client renews BEFORE expiry, extend from the existing expiry date; after
        // expiry, start fresh from now.
        $isRenewal = $existing && in_array($existing->status, ['active', 'past_due', 'expired'], true)
            && $existing->current_period_end !== null;
        $base = ($isRenewal && $existing->current_period_end->isFuture())
            ? $existing->current_period_end->copy()
            : now();

        $attributes = array_merge([
            'plan_id' => $plan->id,
            'status' => 'active',
            'current_period_start' => now(),
            'current_period_end' => $base->addMonths($months),
            'cancelled_at' => null,
        ], $gateway);

        if ($existing) {
            if ($isRenewal) {
                $attributes['renewed_at'] = now();
                $attributes['renewal_count'] = (int) $existing->renewal_count + 1;
            }
            $existing->update($attributes);
            $subscription = $existing;
        } else {
            $subscription = Subscription::create(array_merge($attributes, ['tenant_id' => $tenantId]));
        }

        $subscription->load('plan');

        if ($isRenewal) {
            // Confirm the renewal to the client + super admin (never fatal).
            try {
                app(\App\Modules\Billing\Services\SubscriptionNotifier::class)->onRenewal($subscription);
            } catch (\Throwable $e) {
                \Illuminate\Support\Facades\Log::warning('Renewal notification failed: ' . $e->getMessage());
            }
        }

        return $subscription;
    }

    // ---- helpers ----

    private function walletFor(Request $request): ?Wallet
    {
        return Wallet::first(); // tenant-scoped by global scope; one wallet per tenant
    }

    private function walletArray(?Wallet $wallet): array
    {
        return [
            'balance' => $this->money($wallet?->balance_minor ?? 0),
            'balance_minor' => $wallet?->balance_minor ?? 0,
            'reserved' => $this->money($wallet?->reserved_minor ?? 0),
            'currency' => $wallet?->currency ?? 'INR',
            'auto_recharge' => (bool) ($wallet?->auto_recharge ?? false),
        ];
    }

    private function planArray(Plan $p): array
    {
        return [
            'id' => $p->uuid ?? (string) $p->id,
            'name' => $p->name,
            'description' => $p->description,
            'billing_period' => $p->billing_period,
            'price' => (float) $p->price,
            'price_display' => $this->money((int) round($p->price * 100), $p->currency),
            'currency' => $p->currency,
            'trial_days' => $p->trial_days,
            'features' => $p->features ?? [],
            'limits' => $p->limits ?? [],
        ];
    }

    private function subscriptionArray(Subscription $s): array
    {
        return [
            'id' => $s->uuid,
            'status' => $s->status,
            'plan' => $s->plan ? $this->planArray($s->plan) : null,
            'trial_ends_at' => $s->trial_ends_at?->toIso8601String(),
            'current_period_start' => $s->current_period_start?->toIso8601String(),
            'current_period_end' => $s->current_period_end?->toIso8601String(),
            'cancelled_at' => $s->cancelled_at?->toIso8601String(),
        ];
    }

    /** Full invoice shape for listing / viewing / printing. */
    private function invoiceArray(Invoice $inv): array
    {
        return [
            'id' => $inv->uuid,
            'number' => $inv->number,
            'status' => $inv->status,
            'subtotal' => $this->money($inv->subtotal_minor, $inv->currency),
            'tax' => $this->money($inv->tax_minor, $inv->currency),
            'total' => $this->money($inv->total_minor, $inv->currency),
            'subtotal_minor' => $inv->subtotal_minor,
            'tax_minor' => $inv->tax_minor,
            'total_minor' => $inv->total_minor,
            'currency' => $inv->currency,
            'line_items' => $inv->line_items ?? [],
            'meta' => $inv->meta ?? [],
            'issued_at' => $inv->issued_at?->toIso8601String(),
            'paid_at' => $inv->paid_at?->toIso8601String(),
            'due_at' => $inv->due_at?->toIso8601String(),
        ];
    }

    /** Format minor units (paise) into a currency string like "₹1,250.00". */
    private function money(int $minor, string $currency = 'INR'): string
    {
        $symbol = $currency === 'INR' ? '₹' : ($currency === 'USD' ? '$' : $currency . ' ');
        return $symbol . number_format($minor / 100, 2);
    }
}
