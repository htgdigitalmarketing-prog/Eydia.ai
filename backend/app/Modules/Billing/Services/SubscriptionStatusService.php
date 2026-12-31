<?php

namespace App\Modules\Billing\Services;

use App\Models\Subscription;
use App\Models\Tenant;
use App\Support\BillingCycle;
use Carbon\Carbon;

/**
 * Derives a subscription's display status, remaining days and renewal amount.
 * Pure read logic — does not persist anything.
 *
 * Statuses: active | expiring_soon | expired | inactive | renewed
 *   - inactive      : the tenant account was manually deactivated (suspended)
 *   - expired       : the paid period has ended
 *   - expiring_soon : ends within the next 7 days
 *   - renewed       : has been renewed at least once and is currently valid
 *   - active        : currently valid
 */
class SubscriptionStatusService
{
    public const EXPIRING_WINDOW_DAYS = 7;

    public function status(Subscription $sub, ?Tenant $tenant = null): string
    {
        $tenant ??= $sub->tenant;
        if ($tenant && $tenant->status === 'suspended') {
            return 'inactive';
        }

        $end = $sub->current_period_end;
        if ($end === null) {
            return $sub->isActive() ? 'active' : 'expired';
        }

        if ($end->isPast()) {
            return 'expired';
        }

        if ($end->lte(now()->addDays(self::EXPIRING_WINDOW_DAYS))) {
            return 'expiring_soon';
        }

        if ((int) $sub->renewal_count > 0) {
            return 'renewed';
        }

        return 'active';
    }

    /** Whole days until expiry (negative if already expired, 0 if no end). */
    public function remainingDays(Subscription $sub): int
    {
        $end = $sub->current_period_end;
        if ($end === null) {
            return 0;
        }

        return (int) now()->startOfDay()->diffInDays($end->copy()->startOfDay(), false);
    }

    /** Best-guess billing cycle from the current period length. */
    public function cycle(Subscription $sub): string
    {
        $start = $sub->current_period_start;
        $end = $sub->current_period_end;
        if (! $start || ! $end) {
            return $sub->plan?->billing_period === 'yearly' ? 'yearly' : 'monthly';
        }
        $months = max(1, (int) round($start->diffInDays($end) / 30));

        return match (true) {
            $months >= 12 => 'yearly',
            $months >= 6 => 'half_yearly',
            $months >= 3 => 'quarterly',
            default => 'monthly',
        };
    }

    public function cycleLabel(Subscription $sub): string
    {
        return BillingCycle::config($this->cycle($sub))['label'];
    }

    /** The amount to renew for one more cycle (pre-tax, matches pricing page). */
    public function renewalAmount(Subscription $sub): float
    {
        $plan = $sub->plan;
        if (! $plan) {
            return 0.0;
        }

        return round(BillingCycle::price((float) $plan->price, $this->cycle($sub)), 2);
    }

    public function expiryDate(Subscription $sub): ?Carbon
    {
        return $sub->current_period_end;
    }
}
