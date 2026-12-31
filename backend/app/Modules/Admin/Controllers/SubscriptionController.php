<?php

namespace App\Modules\Admin\Controllers;

use App\Http\Controllers\Controller;
use App\Models\Invoice;
use App\Models\Plan;
use App\Models\Subscription;
use App\Models\SubscriptionAuditLog;
use App\Models\SubscriptionNotification;
use App\Models\SubscriptionSetting;
use App\Models\Tenant;
use App\Modules\Billing\Services\SubscriptionNotifier;
use App\Modules\Billing\Services\SubscriptionStatusService;
use App\Support\BillingCycle;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * Super-admin subscription management: overview cards, the management table
 * (with filters / sort / export), per-client history, manual actions (remind,
 * extend, renew, activate/deactivate), notification settings, and the admin
 * notification bell. Super admin only.
 */
class SubscriptionController extends Controller
{
    public function __construct(private readonly SubscriptionStatusService $status)
    {
    }

    // ---- Overview cards -----------------------------------------------------

    public function overview(Request $request): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $rows = $this->rows();

        $count = fn (string $status) => $rows->where('status', $status)->count();

        return $this->ok([
            'overview' => [
                'total_clients' => $rows->count(),
                'active' => $count('active'),
                'expiring_soon' => $count('expiring_soon'),
                'expired' => $count('expired'),
                'inactive' => $count('inactive'),
                'renewed' => $count('renewed'),
            ],
        ]);
    }

    // ---- Management table ---------------------------------------------------

    public function index(Request $request): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $rows = $this->rows();

        // Card / status filter.
        if ($filter = $request->query('filter')) {
            if ($filter !== 'total' && $filter !== 'all') {
                $rows = $rows->where('status', $filter);
            }
        }
        if ($status = $request->query('status')) {
            $rows = $rows->where('status', $status);
        }
        if ($plan = $request->query('plan')) {
            $rows = $rows->where('plan_id', $plan);
        }
        if ($search = trim((string) $request->query('search'))) {
            $needle = mb_strtolower($search);
            $rows = $rows->filter(fn ($r) => str_contains(mb_strtolower((string) $r['company']), $needle)
                || str_contains(mb_strtolower((string) $r['contact']), $needle));
        }
        if ($from = $request->query('from')) {
            $rows = $rows->filter(fn ($r) => $r['expiry_date'] && $r['expiry_date'] >= $from);
        }
        if ($to = $request->query('to')) {
            $rows = $rows->filter(fn ($r) => $r['expiry_date'] && $r['expiry_date'] <= $to);
        }

        // Sort.
        $sort = $request->query('sort', 'expiry_date');
        $dir = $request->query('dir', 'asc') === 'desc' ? 'desc' : 'asc';
        $allowed = ['company', 'plan_name', 'expiry_date', 'remaining_days', 'renewal_amount', 'status', 'start_date'];
        if (in_array($sort, $allowed, true)) {
            $rows = $dir === 'desc' ? $rows->sortByDesc($sort) : $rows->sortBy($sort);
        }
        $rows = $rows->values();

        $total = $rows->count();
        $perPage = min(100, max(10, (int) $request->query('per_page', 25)));
        $page = max(1, (int) $request->query('page', 1));
        $items = $rows->forPage($page, $perPage)->values();

        return $this->ok([
            'subscriptions' => $items,
            'meta' => ['total' => $total, 'per_page' => $perPage, 'current_page' => $page, 'last_page' => (int) ceil($total / $perPage)],
        ]);
    }

    public function export(Request $request): StreamedResponse
    {
        $this->ensureSuperAdmin($request);
        $rows = $this->rows();
        if ($filter = $request->query('filter')) {
            if ($filter !== 'total' && $filter !== 'all') {
                $rows = $rows->where('status', $filter);
            }
        }

        $headers = ['Content-Type' => 'text/csv', 'Content-Disposition' => 'attachment; filename="subscriptions.csv"'];

        return response()->streamDownload(function () use ($rows) {
            $out = fopen('php://output', 'w');
            fputcsv($out, ['Company', 'Contact', 'Plan', 'Billing Cycle', 'Start Date', 'Expiry Date', 'Remaining Days', 'Renewal Amount', 'Payment Status', 'Subscription Status']);
            foreach ($rows as $r) {
                fputcsv($out, [
                    $r['company'], $r['contact'], $r['plan_name'], $r['billing_cycle'],
                    $r['start_date'], $r['expiry_date'], $r['remaining_days'],
                    $r['renewal_amount'], $r['payment_status'], $r['status'],
                ]);
            }
            fclose($out);
        }, 'subscriptions.csv', $headers);
    }

    // ---- Per-client history -------------------------------------------------

    public function history(Request $request, string $uuid): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $tenant = $this->tenant($uuid);

        $invoices = Invoice::withoutGlobalScopes()
            ->where('tenant_id', $tenant->id)
            ->orderByDesc('issued_at')->orderByDesc('id')->limit(100)->get();

        $logs = SubscriptionAuditLog::where('tenant_id', $tenant->id)
            ->orderByDesc('id')->limit(100)->get();

        return $this->ok([
            'payments' => $invoices->map(fn ($inv) => [
                'number' => $inv->number,
                'plan' => data_get($inv->meta, 'plan_name'),
                'months' => (int) data_get($inv->meta, 'billing_months', 0) ?: null,
                'status' => $inv->status,
                'total' => $this->money($inv->total_minor, $inv->currency),
                'issued_at' => $inv->issued_at?->toIso8601String(),
            ])->values(),
            'audit' => $logs->map(fn ($l) => [
                'action' => $l->action,
                'details' => $l->details,
                'at' => $l->created_at?->toIso8601String(),
            ])->values(),
        ]);
    }

    // ---- Manual actions -----------------------------------------------------

    public function remind(Request $request, string $uuid, SubscriptionNotifier $notifier): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $tenant = $this->tenant($uuid);
        $sub = $this->latestSub($tenant->id);
        abort_unless($sub !== null, 404, 'No subscription for this client.');

        $notifier->manualReminder($sub, $request->user()->id);

        return $this->ok(['message' => 'Reminder sent.']);
    }

    public function extend(Request $request, string $uuid): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $data = $request->validate(['days' => ['required', 'integer', 'min:1', 'max:3650']]);
        $tenant = $this->tenant($uuid);
        $sub = $this->latestSub($tenant->id);
        abort_unless($sub !== null, 404, 'No subscription for this client.');

        $base = $sub->current_period_end && $sub->current_period_end->isFuture()
            ? $sub->current_period_end->copy()
            : now();
        $sub->forceFill([
            'current_period_end' => $base->addDays((int) $data['days']),
            'status' => 'active',
        ])->save();

        SubscriptionAuditLog::create([
            'tenant_id' => $tenant->id,
            'subscription_id' => $sub->id,
            'action' => 'extend',
            'details' => ['days' => (int) $data['days'], 'new_expiry' => $sub->current_period_end?->toDateString()],
            'performed_by' => $request->user()->id,
        ]);

        return $this->ok(['message' => 'Validity extended to ' . $sub->current_period_end?->toDateString() . '.']);
    }

    public function renew(Request $request, string $uuid, SubscriptionNotifier $notifier): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $tenant = $this->tenant($uuid);
        $sub = $this->latestSub($tenant->id);
        abort_unless($sub !== null && $sub->plan !== null, 404, 'No subscription/plan for this client.');

        $cycle = $this->status->cycle($sub);
        $months = BillingCycle::months($cycle);
        $base = $sub->current_period_end && $sub->current_period_end->isFuture()
            ? $sub->current_period_end->copy()
            : now();

        $sub->forceFill([
            'status' => 'active',
            'current_period_start' => now(),
            'current_period_end' => $base->addMonths($months),
            'renewed_at' => now(),
            'renewal_count' => (int) $sub->renewal_count + 1,
        ])->save();

        $notifier->onRenewal($sub, $request->user()->id, manual: true);

        return $this->ok(['message' => 'Subscription renewed to ' . $sub->current_period_end?->toDateString() . '.']);
    }

    // ---- Notification settings ---------------------------------------------

    public function settings(Request $request): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $s = SubscriptionSetting::current();

        return $this->ok(['settings' => [
            'reminder_days' => $s->reminderDays(),
            'whatsapp_enabled' => (bool) $s->whatsapp_enabled,
            'whatsapp_phone_uuid' => $s->whatsapp_phone_uuid,
            'whatsapp_template' => $s->whatsapp_template,
            'whatsapp_language' => $s->whatsapp_language ?: 'en',
        ]]);
    }

    public function updateSettings(Request $request): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $data = $request->validate([
            'reminder_days' => ['sometimes', 'array', 'max:10'],
            'reminder_days.*' => ['integer', 'min:1', 'max:90'],
            'whatsapp_enabled' => ['sometimes', 'boolean'],
            'whatsapp_phone_uuid' => ['sometimes', 'nullable', 'string', 'max:64'],
            'whatsapp_template' => ['sometimes', 'nullable', 'string', 'max:120'],
            'whatsapp_language' => ['sometimes', 'nullable', 'string', 'max:10'],
        ]);

        $s = SubscriptionSetting::current();
        $s->fill($data)->save();

        return $this->ok(['message' => 'Notification settings saved.', 'settings' => [
            'reminder_days' => $s->reminderDays(),
            'whatsapp_enabled' => (bool) $s->whatsapp_enabled,
            'whatsapp_phone_uuid' => $s->whatsapp_phone_uuid,
            'whatsapp_template' => $s->whatsapp_template,
            'whatsapp_language' => $s->whatsapp_language ?: 'en',
        ]]);
    }

    // ---- Admin notification bell -------------------------------------------

    public function notifications(Request $request): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $items = SubscriptionNotification::where('audience', 'admin')
            ->latest('id')->limit(50)->get();

        return $this->ok([
            'notifications' => $items->map(fn (SubscriptionNotification $n) => [
                'id' => $n->uuid,
                'event' => $n->event,
                'title' => $n->title,
                'body' => $n->body,
                'data' => $n->data,
                'client' => $n->tenant_id ? ($n->tenant?->uuid ?? (string) $n->tenant_id) : null,
                'read' => $n->read_at !== null,
                'created_at' => $n->created_at?->toIso8601String(),
            ])->all(),
            'unread' => SubscriptionNotification::where('audience', 'admin')->whereNull('read_at')->count(),
        ]);
    }

    public function unreadCount(Request $request): JsonResponse
    {
        $this->ensureSuperAdmin($request);

        return $this->ok(['unread' => SubscriptionNotification::where('audience', 'admin')->whereNull('read_at')->count()]);
    }

    public function markRead(Request $request, string $uuid): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $n = SubscriptionNotification::where('audience', 'admin')->where('uuid', $uuid)->firstOrFail();
        $n->forceFill(['read_at' => now()])->save();

        return $this->ok(['message' => 'Marked read.']);
    }

    public function readAll(Request $request): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        SubscriptionNotification::where('audience', 'admin')->whereNull('read_at')->update(['read_at' => now()]);

        return $this->ok(['message' => 'All marked read.']);
    }

    // ---- Shared row builder -------------------------------------------------

    /** @return \Illuminate\Support\Collection<int,array<string,mixed>> */
    private function rows()
    {
        $tenants = Tenant::query()->get();

        $subs = Subscription::withoutGlobalScopes()->with('plan')->get()
            ->groupBy('tenant_id')->map(fn ($g) => $g->sortByDesc('id')->first());

        // Latest invoice per tenant → payment status.
        $invoices = Invoice::withoutGlobalScopes()->get()
            ->groupBy('tenant_id')->map(fn ($g) => $g->sortByDesc('id')->first());

        return $tenants->map(function (Tenant $t) use ($subs, $invoices) {
            $sub = $subs->get($t->id);
            $inv = $invoices->get($t->id);

            $status = $sub ? $this->status->status($sub, $t) : ($t->status === 'suspended' ? 'inactive' : 'expired');

            return [
                'tenant_id' => $t->uuid ?? (string) $t->id,
                'subscription_id' => $sub?->uuid,
                'company' => $t->company_name ?: $t->name,
                'contact' => $t->phone,
                'plan_id' => $sub?->plan?->uuid,
                'plan_name' => $sub?->plan?->name ?? '—',
                'billing_cycle' => $sub ? $this->status->cycleLabel($sub) : '—',
                'start_date' => $sub?->current_period_start?->toDateString(),
                'expiry_date' => $sub?->current_period_end?->toDateString(),
                'remaining_days' => $sub ? $this->status->remainingDays($sub) : null,
                'renewal_amount' => $sub ? $this->status->renewalAmount($sub) : 0,
                'renewal_amount_display' => $sub ? $this->money((int) round($this->status->renewalAmount($sub) * 100), $sub->plan?->currency ?? 'INR') : '—',
                'payment_status' => $inv?->status ?? 'none',
                'status' => $status,
                'account_active' => $t->status !== 'suspended',
            ];
        });
    }

    // ---- Helpers ------------------------------------------------------------

    private function latestSub(int $tenantId): ?Subscription
    {
        return Subscription::withoutGlobalScopes()->with('plan', 'tenant')
            ->where('tenant_id', $tenantId)->latest('id')->first();
    }

    private function tenant(string $uuid): Tenant
    {
        return Tenant::where('uuid', $uuid)->firstOrFail();
    }

    private function money(int $minor, string $currency = 'INR'): string
    {
        $symbol = $currency === 'INR' ? '₹' : ($currency === 'USD' ? '$' : $currency . ' ');

        return $symbol . number_format($minor / 100, 2);
    }

    private function ensureSuperAdmin(Request $request): void
    {
        abort_unless((bool) $request->user()?->is_super_admin, 403, 'Super admin only.');
    }
}
