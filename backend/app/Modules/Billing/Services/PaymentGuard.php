<?php

namespace App\Modules\Billing\Services;

use Illuminate\Support\Facades\Http;

/**
 * Server-side checks on a paid Razorpay order: the client can send any plan_id /
 * pack_id after paying, so we read the order back from Razorpay and make sure the
 * amount it was created+paid for matches what we are about to grant, and that it
 * belongs to this tenant.
 */
class PaymentGuard
{
    /**
     * Returns null when the order is valid for this tenant+amount, otherwise a
     * human-readable error message. When Razorpay is not configured it returns null
     * (the caller's signature check already failed in that case).
     */
    public function orderMismatch(string $orderId, int $expectedTotalMinor, int $tenantId): ?string
    {
        $key = config('services.razorpay.key');
        $secret = config('services.razorpay.secret');
        if (! $key || ! $secret) {
            return null;
        }

        $res = Http::withBasicAuth($key, $secret)->acceptJson()
            ->get('https://api.razorpay.com/v1/orders/' . $orderId);
        if ($res->failed()) {
            return 'Could not verify the payment order. Please contact support.';
        }

        $amount = (int) $res->json('amount', 0);
        $amountPaid = (int) $res->json('amount_paid', 0);
        $orderTenant = (int) (data_get($res->json(), 'notes.tenant_id') ?? 0);

        if ($orderTenant !== $tenantId) {
            return 'This payment does not belong to your account.';
        }
        if ($amount !== $expectedTotalMinor) {
            return 'Payment amount does not match the selected item. Please contact support.';
        }
        if ($amountPaid < $amount) {
            return 'Payment is not fully captured yet. Please try again in a moment.';
        }

        return null;
    }
}
