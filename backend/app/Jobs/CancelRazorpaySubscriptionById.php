<?php

namespace App\Jobs;

use App\Modules\Billing\Services\RazorpaySubscriptionService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;

/**
 * Cancels ONE Razorpay autopay subscription by its gateway id. Used when a plan is
 * removed (admin "— No plan —") or replaced on upgrade, so the old mandate stops
 * charging. Idempotent (an already-cancelled subscription is treated as success);
 * on a real failure it throws and the queue retries until it succeeds.
 */
class CancelRazorpaySubscriptionById implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    /** @var array<int,int> escalating retry delays (seconds). */
    public array $backoff = [60, 300, 900, 3600];

    public function __construct(public string $gatewaySubscriptionId)
    {
    }

    public function retryUntil(): \DateTimeInterface
    {
        return now()->addDay();
    }

    public function handle(RazorpaySubscriptionService $razorpay): void
    {
        if ($this->gatewaySubscriptionId === '' || ! $razorpay->configured()) {
            return;
        }

        if (! $razorpay->cancelSubscription($this->gatewaySubscriptionId, false)) {
            throw new \RuntimeException(
                "Razorpay cancel failed for {$this->gatewaySubscriptionId}: " . (string) $razorpay->getLastError()
            );
        }

        Log::info('Razorpay autopay cancelled', ['subscription' => $this->gatewaySubscriptionId]);
    }
}
