<?php

namespace App\Jobs;

use App\Models\Subscription;
use App\Modules\Billing\Services\RazorpaySubscriptionService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;

/**
 * Cancels a deleted tenant's Razorpay autopay so it stops charging the customer.
 * Dispatched when the last member deletes their account, or a super admin deletes
 * the company. Runs on the queue: if Razorpay is unreachable the job throws and is
 * retried (per backoff) until it succeeds, so the account deletion itself never
 * waits on, or fails because of, the cancellation.
 */
class CancelTenantAutopay implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    /** @var array<int,int> escalating retry delays (seconds). */
    public array $backoff = [60, 300, 900, 3600];

    public function __construct(public int $tenantId)
    {
    }

    /** Keep retrying for a day; autopay rarely stays unreachable longer than that. */
    public function retryUntil(): \DateTimeInterface
    {
        return now()->addDay();
    }

    public function handle(RazorpaySubscriptionService $razorpay): void
    {
        // No keys configured (local / some test paths) → nothing to cancel.
        if (! $razorpay->configured()) {
            return;
        }

        // The tenant is soft-deleted by now, so bypass the global scopes.
        $subs = Subscription::withoutGlobalScopes()
            ->where('tenant_id', $this->tenantId)
            ->whereNotNull('gateway_subscription_id')
            ->where('gateway_subscription_id', '!=', '')
            ->whereNotIn('status', ['cancelled', 'expired'])
            ->get();

        $failed = [];
        foreach ($subs as $sub) {
            try {
                // cancel_at_cycle_end = 0 → stop billing now, not at the next cycle.
                if (! $razorpay->cancelSubscription($sub->gateway_subscription_id, false)) {
                    $failed[] = $sub->gateway_subscription_id; // keep cancelling the rest

                    continue;
                }
            } catch (\Throwable $e) {
                $failed[] = $sub->gateway_subscription_id;

                continue;
            }

            $sub->forceFill(['status' => 'cancelled', 'cancelled_at' => now()])->saveQuietly();
            Log::info('Razorpay autopay cancelled for deleted tenant', [
                'tenant_id' => $this->tenantId,
                'subscription' => $sub->gateway_subscription_id,
            ]);
        }

        // One subscription failing must not stop the others; throw at the end so the
        // queue retries only what is still outstanding (already-cancelled ones no-op).
        if ($failed !== []) {
            throw new \RuntimeException('Razorpay cancel failed for: ' . implode(', ', $failed));
        }
    }
}
