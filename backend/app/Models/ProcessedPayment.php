<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;

/**
 * Ledger of gateway payment ids we have already redeemed. claim() is the
 * one-and-only-once gate: it inserts the id and returns false if it was already
 * there, so the same razorpay_payment_id cannot grant a plan AND credits (or the
 * same thing twice).
 */
class ProcessedPayment extends Model
{
    protected $fillable = [
        'razorpay_payment_id', 'purpose', 'reference', 'tenant_id', 'amount_minor',
    ];

    /** Insert the payment id once; returns false if it was already redeemed. */
    public static function claim(string $paymentId, string $purpose, ?string $reference, ?int $tenantId, ?int $amountMinor): bool
    {
        return DB::table('processed_payments')->insertOrIgnore([
            'razorpay_payment_id' => $paymentId,
            'purpose' => $purpose,
            'reference' => $reference,
            'tenant_id' => $tenantId,
            'amount_minor' => $amountMinor,
            'created_at' => now(),
            'updated_at' => now(),
        ]) > 0;
    }
}
