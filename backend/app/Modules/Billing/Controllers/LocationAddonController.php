<?php

namespace App\Modules\Billing\Controllers;

use App\Http\Controllers\Controller;
use App\Models\BillingSetting;
use App\Models\Tenant;
use App\Modules\Gbp\Services\GbpSlotService;
use App\Support\Gst;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

/**
 * Buy extra GBP location slots. When a client's location slots are full they can
 * purchase more at the Super-Admin-set per-location price (GST-inclusive) via a
 * one-time Razorpay payment. Each successful purchase raises the tenant's
 * location limit (stored as the tenants.settings.location_limit override), so the
 * client can connect that many more Google locations.
 *
 * Mirrors the credit-pack top-up flow (order → Razorpay → verify → apply) with
 * two safety additions: the paid quantity is read back from the Razorpay order's
 * notes (never trusted from the client), and each order_id is applied only once.
 */
class LocationAddonController extends Controller
{
    public function __construct(private readonly GbpSlotService $slots) {}

    /**
     * Whole months left on the tenant's current plan (rounded up, min 1). The
     * per-location price is charged per month for the months remaining, so an
     * extra location costs the same for the time it is actually usable and its
     * billing lines up with the plan's expiry. No active term → a single month.
     */
    private function remainingMonths(int $tenantId): int
    {
        $sub = \App\Models\Subscription::withoutGlobalScopes()
            ->where('tenant_id', $tenantId)
            ->whereIn('status', ['active', 'trialing'])
            ->latest('id')
            ->first();

        $end = $sub?->current_period_end;
        if (! $end || $end->isPast()) {
            return 1;
        }

        return max(1, (int) ceil(now()->floatDiffInMonths($end)));
    }

    /** Current per-location price + this tenant's slot usage (for the Buy UI). */
    public function info(Request $request): JsonResponse
    {
        $tenantId = (int) $request->user()->tenant_id;
        $s = BillingSetting::current();
        $monthly = (float) $s->location_price;
        $rate = (int) $s->location_gst_rate;
        $months = $this->remainingMonths($tenantId);

        $limit = $this->slots->limit($tenantId); // null = unlimited

        return $this->ok([
            'configured' => $monthly > 0,
            // `price` is the amount charged per location now (monthly rate × the
            // months left on the plan); the UI can show the breakdown below it.
            'price' => round($monthly * $months, 2),
            'monthly_price' => $monthly,
            'months' => $months,
            'gst_rate' => $rate,
            'currency' => 'INR',
            'limit' => $limit,
            'used' => $this->slots->usedCount($tenantId),
            'connected' => $this->slots->connectedCount($tenantId),
        ]);
    }

    /** Create a Razorpay order for `quantity` extra locations. */
    public function order(Request $request): JsonResponse
    {
        $data = $request->validate(['quantity' => ['required', 'integer', 'min:1', 'max:100']]);
        $tenantId = (int) $request->user()->tenant_id;
        $qty = (int) $data['quantity'];

        $s = BillingSetting::current();
        $monthly = (float) $s->location_price;
        $rate = (int) $s->location_gst_rate;

        if ($monthly <= 0) {
            return $this->fail('Extra locations are not available for purchase right now. Please contact support.', [], 503);
        }

        // Unlimited plans don't need to buy more.
        if ($this->slots->limit($tenantId) === null) {
            return $this->fail('Your plan already allows unlimited locations — no purchase needed.', [], 422);
        }

        $key = config('services.razorpay.key');
        $secret = config('services.razorpay.secret');
        if (! $key || ! $secret) {
            return $this->fail('Online payments are not configured. Please contact support.', [], 503);
        }

        // Charge the per-location monthly rate for the months left on the plan, so
        // the price matches how long the extra location is usable.
        $months = $this->remainingMonths($tenantId);
        $price = $monthly * $months;
        $g = Gst::inclusivePaise($price * $qty, $rate);

        $response = Http::withBasicAuth($key, $secret)->acceptJson()
            ->post('https://api.razorpay.com/v1/orders', [
                'amount' => $g['total'],
                'currency' => 'INR',
                'receipt' => 'loc_' . $tenantId . '_' . now()->timestamp,
                'notes' => [
                    'type' => 'location_addon',
                    'quantity' => (string) $qty,
                    'tenant_id' => (string) $tenantId,
                    'months' => (string) $months,
                ],
            ]);

        if ($response->failed()) {
            $msg = data_get($response->json(), 'error.description', 'Could not create the payment order.');

            return $this->fail('Razorpay: ' . $msg, [], 502);
        }

        return $this->ok([
            'order_id' => $response->json('id'),
            'amount' => $g['total'],
            'subtotal' => $g['base'],
            'tax' => $g['tax'],
            'gst_rate' => $g['rate'],
            'currency' => 'INR',
            'key_id' => $key,
            'quantity' => $qty,
            'price' => $price,
            'monthly_price' => $monthly,
            'months' => $months,
        ]);
    }

    /** Verify a Razorpay payment and raise this tenant's location limit. */
    public function confirm(Request $request): JsonResponse
    {
        $data = $request->validate([
            'razorpay_order_id' => ['required', 'string'],
            'razorpay_payment_id' => ['required', 'string'],
            'razorpay_signature' => ['required', 'string'],
        ]);

        $tenantId = (int) $request->user()->tenant_id;
        $key = config('services.razorpay.key');
        $secret = config('services.razorpay.secret');

        $expected = hash_hmac('sha256', $data['razorpay_order_id'] . '|' . $data['razorpay_payment_id'], (string) $secret);
        if (! hash_equals($expected, $data['razorpay_signature'])) {
            Log::warning('location_addon.verify: signature mismatch', ['order_id' => $data['razorpay_order_id']]);

            return $this->fail('Payment verification failed. If money was deducted it will be refunded automatically.', [], 422);
        }

        // Read the server-trusted quantity + tenant from the order's notes — never
        // trust a quantity sent by the client for billing.
        $order = Http::withBasicAuth($key, $secret)->acceptJson()
            ->get('https://api.razorpay.com/v1/orders/' . $data['razorpay_order_id']);
        if ($order->failed()) {
            return $this->fail('Could not verify the payment order. Please contact support.', [], 502);
        }
        $notes = (array) $order->json('notes', []);
        $qty = (int) ($notes['quantity'] ?? 0);
        $orderTenant = (int) ($notes['tenant_id'] ?? 0);
        $amountPaid = (int) $order->json('amount_paid', 0);
        $amount = (int) $order->json('amount', 0);

        if ($qty < 1 || ($notes['type'] ?? '') !== 'location_addon' || $orderTenant !== $tenantId) {
            return $this->fail('This payment does not match a location purchase for your account.', [], 422);
        }
        if ($amountPaid < $amount) {
            return $this->fail('Payment is not fully captured yet. Please try again in a moment.', [], 422);
        }

        $tenant = Tenant::find($tenantId);
        $settings = $tenant->settings ?? [];

        // Idempotency: apply each Razorpay order only once.
        $applied = (array) ($settings['location_addon_orders'] ?? []);
        if (in_array($data['razorpay_order_id'], $applied, true)) {
            return $this->ok([
                'message' => 'This payment was already applied.',
                'limit' => $this->slots->limit($tenantId),
                'added' => 0,
            ]);
        }

        $current = $this->slots->limit($tenantId); // null = unlimited
        if ($current === null) {
            // Became unlimited between order and confirm — still record the order.
            $applied[] = $data['razorpay_order_id'];
            $settings['location_addon_orders'] = array_slice($applied, -200);
            $tenant->update(['settings' => $settings]);

            return $this->ok(['message' => 'Your plan already allows unlimited locations.', 'limit' => null, 'added' => 0]);
        }

        $newLimit = (int) $current + $qty;
        $applied[] = $data['razorpay_order_id'];
        $settings['location_addon_orders'] = array_slice($applied, -200);
        $settings['location_limit'] = $newLimit;
        $tenant->update(['settings' => $settings]);

        return $this->ok([
            'message' => "Payment successful — {$qty} location" . ($qty === 1 ? '' : 's')
                . " added. You can now connect up to {$newLimit} locations.",
            'limit' => $newLimit,
            'added' => $qty,
        ]);
    }
}
