<?php

namespace App\Modules\Billing\Services;

use App\Models\Subscription;
use App\Models\SubscriptionAuditLog;
use App\Models\SubscriptionNotification;
use App\Models\SubscriptionSetting;
use App\Models\Tenant;
use Illuminate\Support\Str;

/**
 * Generates subscription lifecycle notifications (reminders, expiry, renewal) for
 * both the super admin and the client, with duplicate protection per
 * subscription + event + billing period. Also drives best-effort WhatsApp.
 */
class SubscriptionNotifier
{
    public function __construct(
        private readonly SubscriptionStatusService $status,
        private readonly SubscriptionWhatsAppNotifier $whatsapp,
    ) {
    }

    /**
     * Scan every tenant's current subscription and emit any due reminders /
     * expiry notifications. Safe to run repeatedly (duplicates are ignored).
     *
     * @return array{checked:int,reminders:int,expired:int}
     */
    public function runDaily(): array
    {
        $checked = 0;
        $reminders = 0;
        $expired = 0;
        $thresholds = SubscriptionSetting::current()->reminderDays();

        Tenant::query()->chunkById(200, function ($tenants) use (&$checked, &$reminders, &$expired, $thresholds) {
            foreach ($tenants as $tenant) {
                $sub = Subscription::withoutGlobalScopes()
                    ->with('plan')
                    ->where('tenant_id', $tenant->id)
                    ->latest('id')
                    ->first();
                if (! $sub || ! $sub->current_period_end) {
                    continue;
                }
                $checked++;

                $remaining = $this->status->remainingDays($sub);

                // Keep the stored status consistent once the period has ended.
                if ($remaining < 0 && $sub->status === 'active') {
                    $sub->forceFill(['status' => 'expired'])->save();
                }

                if ($remaining < 0) {
                    if ($this->emit($sub, $tenant, 'expired') !== null) {
                        $expired++;
                    }

                    continue;
                }

                // Fire only the TIGHTEST threshold the remaining days fall within
                // (e.g. 3 days left → the "3-day" reminder, not also 7 and 15).
                // $thresholds is sorted desc, so the last match is the smallest.
                $band = null;
                foreach ($thresholds as $days) {
                    if ($remaining <= $days) {
                        $band = $days;
                    }
                }
                if ($band !== null && $this->emit($sub, $tenant, 'reminder_' . $band) !== null) {
                    $reminders++;
                }
            }
        });

        return ['checked' => $checked, 'reminders' => $reminders, 'expired' => $expired];
    }

    /**
     * Record a successful renewal and confirm it to the client + super admin.
     */
    public function onRenewal(Subscription $sub, ?int $performedBy = null, bool $manual = false): void
    {
        $sub->loadMissing('plan', 'tenant');
        $tenant = $sub->tenant;

        $this->emit($sub, $tenant, 'renewed', force: true);

        SubscriptionAuditLog::create([
            'tenant_id' => $sub->tenant_id,
            'subscription_id' => $sub->id,
            'action' => $manual ? 'manual_renew' : 'renew',
            'details' => [
                'plan' => $sub->plan?->name,
                'expiry_date' => $sub->current_period_end?->toDateString(),
                'renewal_count' => $sub->renewal_count,
            ],
            'performed_by' => $performedBy,
        ]);
    }

    /** A super-admin-triggered manual reminder (always sent, not deduped). */
    public function manualReminder(Subscription $sub, ?int $performedBy = null): void
    {
        $sub->loadMissing('plan', 'tenant');
        $tenant = $sub->tenant;

        $this->emit($sub, $tenant, 'manual', force: true, allowRepeat: true);

        SubscriptionAuditLog::create([
            'tenant_id' => $sub->tenant_id,
            'subscription_id' => $sub->id,
            'action' => 'manual_reminder',
            'details' => ['expiry_date' => $sub->current_period_end?->toDateString()],
            'performed_by' => $performedBy,
        ]);
    }

    /**
     * Create the client + admin notification for an event, deduped per period
     * unless $allowRepeat. Returns the client notification (or null if deduped).
     */
    private function emit(Subscription $sub, ?Tenant $tenant, string $event, bool $force = false, bool $allowRepeat = false): ?SubscriptionNotification
    {
        $data = $this->payload($sub, $tenant);
        $periodEnd = $allowRepeat ? null : $sub->current_period_end?->toDateString();

        $clientText = $this->text($event, $data, false);
        $adminText = $this->text($event, $data, true);

        $client = $this->store($sub, $tenant?->id, 'client', $event, $periodEnd, $clientText, $data, $allowRepeat);
        $this->store($sub, $tenant?->id, 'admin', $event, $periodEnd, $adminText, $data, $allowRepeat);

        if ($client !== null) {
            $this->whatsapp->maybeSend($client);
        }

        return $client;
    }

    private function store(Subscription $sub, ?int $tenantId, string $audience, string $event, ?string $periodEnd, array $text, array $data, bool $allowRepeat): ?SubscriptionNotification
    {
        $attrs = [
            'tenant_id' => $tenantId,
            'subscription_id' => $sub->id,
            'audience' => $audience,
            'event' => $event,
            'title' => $text['title'],
            'body' => $text['body'],
            'data' => $data,
            'period_end' => $periodEnd,
        ];

        if ($allowRepeat) {
            $n = new SubscriptionNotification();
            $n->uuid = (string) Str::uuid();
            $n->fill($attrs)->save();

            return $n;
        }

        // Deduped: one per (subscription, audience, event, period_end). Compare by
        // date part so a date-vs-datetime storage mismatch never re-inserts.
        $existing = SubscriptionNotification::where('subscription_id', $sub->id)
            ->where('audience', $audience)
            ->where('event', $event)
            ->when($periodEnd === null, fn ($q) => $q->whereNull('period_end'))
            ->when($periodEnd !== null, fn ($q) => $q->whereDate('period_end', $periodEnd))
            ->first();
        if ($existing) {
            return null;
        }

        $n = new SubscriptionNotification();
        $n->uuid = (string) Str::uuid();
        $n->fill($attrs)->save();

        return $n;
    }

    private function payload(Subscription $sub, ?Tenant $tenant): array
    {
        return [
            'company' => $tenant?->company_name ?: $tenant?->name,
            'plan' => $sub->plan?->name,
            'billing_cycle' => $this->status->cycleLabel($sub),
            'expiry_date' => $sub->current_period_end?->toDateString(),
            'remaining_days' => $this->status->remainingDays($sub),
            'status' => $this->status->status($sub, $tenant),
            'renewal_amount' => $this->status->renewalAmount($sub),
        ];
    }

    /** @return array{title:string,body:string} */
    private function text(string $event, array $data, bool $admin): array
    {
        $plan = $data['plan'] ?? 'your plan';
        $date = $data['expiry_date'] ?? '';
        $days = (int) ($data['remaining_days'] ?? 0);
        $company = $data['company'] ?? 'A client';

        if ($admin) {
            $suffix = " — {$company}: {$plan}, expires {$date} ({$days} day" . ($days === 1 ? '' : 's') . ' left)';

            return match ($event) {
                'expired' => ['title' => 'Client subscription expired', 'body' => "{$company}'s {$plan} plan expired on {$date}."],
                'renewed' => ['title' => 'Client renewed', 'body' => "{$company} renewed their {$plan} plan. New expiry {$date}."],
                'manual' => ['title' => 'Reminder sent', 'body' => "Manual renewal reminder sent to {$company} ({$plan})."],
                default => ['title' => 'Subscription expiring', 'body' => 'Renewal reminder' . $suffix . '.'],
            };
        }

        return match ($event) {
            'reminder_15', 'reminder_3' => ['title' => 'Renewal reminder', 'body' => "Your {$plan} plan expires on {$date} ({$days} days left). Renew now to keep your services running."],
            'reminder_7' => ['title' => 'Your plan expires soon', 'body' => "Only {$days} days left — your {$plan} plan expires on {$date}. Renew to avoid any interruption."],
            'reminder_1' => ['title' => 'Urgent: plan expires tomorrow', 'body' => "Your {$plan} plan expires on {$date}. Renew today to stay active."],
            'expired' => ['title' => 'Plan expired', 'body' => "Your {$plan} plan expired on {$date}. Renew now to restore access."],
            'renewed' => ['title' => 'Renewal confirmed', 'body' => "Thank you! Your {$plan} plan is renewed. New expiry: {$date}."],
            'manual' => ['title' => 'Renewal reminder', 'body' => "Your {$plan} plan expires on {$date}. Please renew to continue."],
            default => ['title' => 'Subscription update', 'body' => "Your {$plan} plan expires on {$date}."],
        };
    }
}
