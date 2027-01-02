<?php

namespace App\Modules\Admin\Controllers;

use App\Http\Controllers\Controller;
use App\Models\Plan;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Auth\Actions\RegisterTenantAction;
use App\Modules\Auth\DTOs\RegisterData;
use App\Modules\Auth\Resources\UserResource;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\Rule;

/**
 * Platform (super-admin) management of companies. A "company" is a tenant plus
 * its owner account. Only super admins may use these endpoints.
 */
class CompanyController extends Controller
{
    public function __construct(private readonly RegisterTenantAction $register) {}

    public function index(Request $request): JsonResponse
    {
        $this->ensureSuperAdmin($request);

        $tenants = Tenant::query()
            ->withCount(['users'])
            ->orderByDesc('created_at')
            ->get();

        $limits = app(\App\Modules\Billing\Services\PlanLimitService::class);
        $slots = app(\App\Modules\Gbp\Services\GbpSlotService::class);

        return $this->ok([
            'companies' => $tenants->map(function (Tenant $t) use ($limits, $slots) {
                $owner = \App\Models\User::where('tenant_id', $t->id)->orderBy('id')->first();
                $plan = $limits->planFor($t->id);
                $agentLimit = $limits->limit($t->id, 'max_agents');
                // Current plan duration in months, so the admin's duration dropdown
                // can pre-select the real value instead of defaulting to 1 month.
                $planMonths = null;
                if ($plan) {
                    $sub = Subscription::withoutGlobalScopes()
                        ->where('tenant_id', $t->id)->latest('id')->first();
                    $m = (int) data_get($sub?->meta, 'billing_months', 0);
                    if ($m <= 0) {
                        $m = self::CYCLE_MONTHS[$plan->billing_period] ?? ($plan->billing_period === 'yearly' ? 12 : 1);
                    }
                    $planMonths = $m > 0 ? $m : null;
                }
                $override = $slots->override($t->id); // null = none, -1 = unlimited, else int
                return [
                    'id' => $t->uuid ?? (string) $t->id,
                    'name' => $t->company_name ?? $t->name,
                    'status' => $t->status,
                    'users_count' => $t->users_count,
                    'owner_name' => $owner?->name,
                    'owner_email' => $owner?->email,
                    'plan_id' => $plan?->uuid,
                    'plan_name' => $plan?->name,
                    'plan_months' => $planMonths, // null = no plan; else current duration
                    'agents_used' => $limits->usage($t->id, 'agents'),
                    'agents_limit' => $agentLimit, // null = unlimited
                    // GBP location limit: the super-admin override (null = none set),
                    // and the effective limit actually in force (override or plan).
                    'location_limit_override' => $override,     // null | -1 (unlimited) | int
                    'location_limit_effective' => $slots->limit($t->id), // null = unlimited
                    // Per-company switch for the one-click "GBP Lead Automation" funnel.
                    'lead_flow_enabled' => (bool) ($t->settings['lead_flow_enabled'] ?? false),
                    'trial_ends_at' => $t->trial_ends_at?->toIso8601String(),
                    'created_at' => $t->created_at?->toIso8601String(),
                ];
            }),
            'plans' => Plan::where('is_active', true)->orderBy('price')->orderBy('sort_order')
                ->get()->map(fn (Plan $p) => ['id' => $p->uuid, 'name' => $p->name]),
        ]);
    }

    /** Months for a billing-cycle label; used as the default when the admin
     *  doesn't pick a custom duration. */
    private const CYCLE_MONTHS = ['monthly' => 1, 'quarterly' => 3, 'half_yearly' => 6, 'yearly' => 12];

    /**
     * Set a tenant's plan by pointing its (latest) subscription at the plan.
     * A super admin may choose the DURATION in months (1/3/6/12…); when omitted
     * we fall back to the plan's own billing period. The chosen duration drives
     * current_period_end so the billing receipt / billing page show the real
     * validity (fixes a 3-month plan showing as 1 month).
     */
    private function setTenantPlan(int $tenantId, string $planUuid, ?int $months = null): void
    {
        $plan = Plan::where('uuid', $planUuid)->firstOrFail();

        $months = $months && $months > 0
            ? $months
            : (self::CYCLE_MONTHS[$plan->billing_period] ?? ($plan->billing_period === 'yearly' ? 12 : 1));

        $start = now();
        $end = (clone $start)->addMonths($months);
        $label = array_search($months, self::CYCLE_MONTHS, true) ?: ($months . ' months');

        $sub = Subscription::withoutGlobalScopes()->where('tenant_id', $tenantId)->latest('id')->first();
        $meta = ($sub?->meta ?? []);
        $meta['billing_period'] = $label;
        $meta['billing_months'] = $months;
        $meta['assigned_by_admin'] = true;

        $attrs = [
            'plan_id' => $plan->id,
            'status' => 'active',
            'current_period_start' => $start,
            'current_period_end' => $end,
            'meta' => $meta,
        ];
        if ($sub) {
            $sub->update($attrs);
        } else {
            Subscription::create(array_merge($attrs, ['tenant_id' => $tenantId]));
        }
    }

    /**
     * Remove a tenant's plan ("— No plan —"): cancel its latest subscription so
     * planFor() returns null and the tenant drops to the free/explore state.
     */
    private function clearTenantPlan(int $tenantId): void
    {
        $sub = Subscription::withoutGlobalScopes()->where('tenant_id', $tenantId)->latest('id')->first();
        if ($sub) {
            // Stop the Razorpay autopay mandate too, or it keeps charging after the
            // plan is removed (bg retries until Razorpay confirms).
            if ($sub->gateway_subscription_id) {
                \App\Jobs\CancelRazorpaySubscriptionById::dispatch($sub->gateway_subscription_id);
            }
            $sub->update(['status' => 'cancelled', 'current_period_end' => now()]);
        }
    }

    public function assignPlan(Request $request, string $uuid): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $tenant = $this->findTenant($uuid);

        // An empty/absent plan_id means "— No plan —" → remove the plan. Handle it
        // before validation so an empty string doesn't trip the `exists` rule.
        $planId = $request->input('plan_id');
        if (empty($planId)) {
            $this->clearTenantPlan($tenant->id);

            return $this->ok(['message' => 'Plan removed.']);
        }

        $request->validate([
            'plan_id' => ['string', 'exists:plans,uuid'],
            'duration_months' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:120'],
        ]);
        $months = $request->filled('duration_months') ? (int) $request->input('duration_months') : null;
        $this->setTenantPlan($tenant->id, $planId, $months);

        return $this->ok(['message' => 'Plan assigned.' . ($months ? " ({$months} month" . ($months === 1 ? '' : 's') . ')' : '')]);
    }

    /**
     * Super admin turns the one-click "GBP Lead Automation" funnel ON/OFF for a
     * company. When ON, that account sees the card on its Chatbot page and can
     * install it — no .env email allowlist edit needed. Body: { enabled: bool }.
     */
    public function setLeadFlow(Request $request, string $uuid): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $tenant = $this->findTenant($uuid);

        $request->validate(['enabled' => ['required', 'boolean']]);
        $enabled = $request->boolean('enabled');

        $settings = $tenant->settings ?? [];
        if ($enabled) {
            $settings['lead_flow_enabled'] = true;
        } else {
            unset($settings['lead_flow_enabled']);
        }
        $tenant->update(['settings' => $settings]);

        return $this->ok([
            'message' => 'GBP Lead Automation ' . ($enabled ? 'enabled' : 'disabled') . ' for this company.',
            'lead_flow_enabled' => $enabled,
        ]);
    }

    /**
     * Super admin sets (or clears) a company's custom GBP location limit, which
     * overrides the plan's limit. Body: { location_limit: <int> | "unlimited" |
     * null }. null / "" clears the override (back to the plan limit).
     */
    public function setLocationLimit(Request $request, string $uuid): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $tenant = $this->findTenant($uuid);

        $raw = $request->input('location_limit');
        $settings = $tenant->settings ?? [];

        if ($raw === null || $raw === '') {
            unset($settings['location_limit']); // clear → fall back to plan
        } elseif ($raw === 'unlimited' || (int) $raw < 0) {
            $settings['location_limit'] = 'unlimited';
        } else {
            $request->validate(['location_limit' => ['integer', 'min:0', 'max:100000']]);
            $settings['location_limit'] = (int) $raw;
        }

        $tenant->update(['settings' => $settings]);

        $effective = app(\App\Modules\Gbp\Services\GbpSlotService::class)->limit($tenant->id);

        return $this->ok([
            'message' => 'Location limit updated.',
            'location_limit_override' => app(\App\Modules\Gbp\Services\GbpSlotService::class)->override($tenant->id),
            'location_limit_effective' => $effective,
        ]);
    }

    /**
     * Super admin resets a company's CONNECTED GBP locations back to 0 by freeing
     * every slot (connected + reserved) and hiding all synced locations. The
     * plan/override limit is untouched — only the "how many are connected" count
     * drops to 0. reconcile() never auto-connects, so each location reappears in
     * the client's "Available locations" list with a Connect button, letting them
     * start fresh and pick which locations to connect.
     */
    public function resetLocations(Request $request, string $uuid): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $tenant = $this->findTenant($uuid);

        $freed = \App\Models\PlanLocationSlot::withoutGlobalScopes()
            ->where('tenant_id', $tenant->id)->count();

        \App\Models\PlanLocationSlot::withoutGlobalScopes()
            ->where('tenant_id', $tenant->id)->delete();

        \App\Models\GbpLocation::withoutGlobalScopes()
            ->where('tenant_id', $tenant->id)->update(['is_hidden' => true]);

        return $this->ok([
            'message' => "Locations reset — freed {$freed} slot" . ($freed === 1 ? '' : 's')
                . '. This company now has 0 connected locations and can connect fresh.',
            'freed' => $freed,
            'location_limit_effective' => app(\App\Modules\Gbp\Services\GbpSlotService::class)->limit($tenant->id),
        ]);
    }

    /**
     * "View as" — issue a token for a company's owner so a super admin can open
     * that client's dashboard from the admin panel. The admin's own token stays
     * valid (the app keeps it and restores it on exit).
     */
    public function impersonate(Request $request, string $uuid): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $tenant = $this->findTenant($uuid);

        // Pick an ACTIVE owner: a suspended/disabled user's token would be refused
        // by the EnsureActiveUser middleware, so "View as admin" must not hand one back.
        $owner = User::where('tenant_id', $tenant->id)
            ->where('status', 'active')
            ->orderBy('id')
            ->first();
        abort_if($owner === null, 404, 'This company has no active owner account to view as.');

        $token = auth('api')->login($owner);

        return $this->ok([
            'token' => $token,
            'user' => new UserResource($owner->load('tenant')),
            'company' => $tenant->company_name ?? $tenant->name,
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $this->ensureSuperAdmin($request);

        $data = $request->validate([
            'company_name' => ['required', 'string', 'max:255'],
            'owner_name' => ['required', 'string', 'max:255'],
            'owner_email' => ['required', 'email', 'max:255', Rule::unique('users', 'email')->whereNull('deleted_at')],
            'password' => ['required', 'string', 'min:8'],
            'phone' => ['nullable', 'string', 'max:32'],
            'plan_id' => ['nullable', 'string', 'exists:plans,uuid'],
            'duration_months' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:120'],
        ]);

        // Preserve the super admin's auth context — the action logs in as the new
        // owner while provisioning tenant records.
        $superAdmin = $request->user();

        $owner = $this->register->execute(new RegisterData(
            companyName: $data['company_name'],
            name: $data['owner_name'],
            email: $data['owner_email'],
            password: $data['password'],
            phone: $data['phone'] ?? null,
        ));

        auth('api')->setUser($superAdmin);

        $tenant = $owner->tenant;

        if (! empty($data['plan_id'])) {
            $this->setTenantPlan($tenant->id, $data['plan_id'], $data['duration_months'] ?? null);
        }

        return $this->ok([
            'company' => [
                'id' => $tenant->uuid ?? (string) $tenant->id,
                'name' => $tenant->company_name ?? $tenant->name,
                'status' => $tenant->status,
                'owner_name' => $owner->name,
                'owner_email' => $owner->email,
                'users_count' => 1,
                'trial_ends_at' => $tenant->trial_ends_at?->toIso8601String(),
                'created_at' => $tenant->created_at?->toIso8601String(),
            ],
        ], 201);
    }

    /**
     * Super admin updates a company and its owner (admin) account:
     * company name, owner name/email/mobile and — optionally — a new password.
     */
    public function update(Request $request, string $uuid): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $tenant = $this->findTenant($uuid);
        $owner = User::where('tenant_id', $tenant->id)->orderBy('id')->first();

        $data = $request->validate([
            'company_name' => ['sometimes', 'required', 'string', 'max:255'],
            'owner_name' => ['sometimes', 'required', 'string', 'max:255'],
            'owner_email' => ['sometimes', 'required', 'email', 'max:255', Rule::unique('users', 'email')->ignore($owner?->id)->whereNull('deleted_at')],
            'phone' => ['nullable', 'string', 'max:32'],
            'password' => ['nullable', 'string', 'min:8'],
        ]);

        if (array_key_exists('company_name', $data)) {
            $tenant->update(['company_name' => $data['company_name'], 'name' => $data['company_name']]);
        }

        if ($owner) {
            $u = [];
            if (array_key_exists('owner_name', $data)) $u['name'] = $data['owner_name'];
            if (array_key_exists('owner_email', $data)) $u['email'] = $data['owner_email'];
            if (array_key_exists('phone', $data)) $u['phone'] = $data['phone'];
            if (! empty($data['password'])) $u['password'] = Hash::make($data['password']);
            if ($u) $owner->update($u);
        }

        return $this->ok([
            'message' => 'Company updated successfully.',
            'company' => [
                'id' => $tenant->uuid ?? (string) $tenant->id,
                'name' => $tenant->company_name ?? $tenant->name,
                'owner_name' => $owner?->name,
                'owner_email' => $owner?->email,
                'status' => $tenant->status,
            ],
        ]);
    }

    /**
     * Platform-wide payment history: every plan invoice across all companies
     * (online Razorpay payments and free activations), newest first.
     */
    public function payments(Request $request): JsonResponse
    {
        $this->ensureSuperAdmin($request);

        $invoices = \App\Models\Invoice::withoutGlobalScopes()
            ->orderByDesc('issued_at')->orderByDesc('id')
            ->limit(500)->get();

        $names = Tenant::query()->pluck('company_name', 'id');
        $altNames = Tenant::query()->pluck('name', 'id');
        // Owner email per tenant — used as a fallback when an invoice has no
        // billing email in its meta (e.g. free activations / older invoices).
        $ownerEmails = \App\Models\User::query()->whereNotNull('tenant_id')
            ->orderBy('id')->get(['tenant_id', 'email'])
            ->groupBy('tenant_id')->map(fn ($g) => $g->first()->email);

        $paid = $invoices->where('status', 'paid');

        return $this->ok([
            'payments' => $invoices->map(function ($inv) use ($names, $altNames, $ownerEmails) {
                $months = (int) data_get($inv->meta, 'billing_months', 0);

                return [
                'id' => $inv->uuid,
                'number' => $inv->number,
                'company' => $names[$inv->tenant_id] ?? $altNames[$inv->tenant_id] ?? ('Company #' . $inv->tenant_id),
                'customer' => data_get($inv->meta, 'customer.name'),
                'customer_email' => data_get($inv->meta, 'customer.email') ?: ($ownerEmails[$inv->tenant_id] ?? null),
                'months' => $months > 0 ? $months : null, // plan duration in months (null = unknown)
                'plan' => data_get($inv->meta, 'plan_name'),
                'status' => $inv->status,
                'gateway' => $inv->gateway,
                'payment_id' => $inv->gateway_invoice_id,
                'total' => $this->money($inv->total_minor, $inv->currency),
                'issued_at' => $inv->issued_at?->toIso8601String(),
                ];
            })->values(),
            'stats' => [
                'count' => $invoices->count(),
                'paid' => $paid->count(),
                'revenue' => $this->money((int) $paid->sum('total_minor')),
            ],
        ]);
    }

    /** Format minor units (paise) into a currency string like "₹1,250.00". */
    private function money(int $minor, string $currency = 'INR'): string
    {
        $symbol = $currency === 'INR' ? '₹' : ($currency === 'USD' ? '$' : $currency . ' ');
        return $symbol . number_format($minor / 100, 2);
    }

    /** All users (owner + agents) of a company — for super-admin management. */
    public function users(Request $request, string $uuid): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $tenant = $this->findTenant($uuid);

        $users = User::where('tenant_id', $tenant->id)->orderBy('id')->get();

        return $this->ok([
            'users' => $users->map(fn (User $u) => [
                'id' => $u->uuid,
                'name' => $u->name,
                'email' => $u->email,
                'status' => $u->status,
                'role' => $u->hasRole('tenant-owner') ? 'Admin' : 'Agent',
            ]),
        ]);
    }

    /** Super admin resets any company user's (Admin or Agent) password. */
    public function resetUserPassword(Request $request, string $uuid, string $userUuid): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $tenant = $this->findTenant($uuid);

        $data = $request->validate(['password' => ['required', 'string', 'min:8']]);

        $user = User::where('uuid', $userUuid)->where('tenant_id', $tenant->id)->firstOrFail();
        $user->update(['password' => \Illuminate\Support\Facades\Hash::make($data['password'])]);

        return $this->ok(['message' => "Password updated for {$user->name}."]);
    }

    public function toggle(Request $request, string $uuid): JsonResponse
    {
        $this->ensureSuperAdmin($request);

        $tenant = $this->findTenant($uuid);
        $suspend = $tenant->status !== 'suspended';

        $tenant->update([
            'status' => $suspend ? 'suspended' : 'active',
            'suspended_at' => $suspend ? now() : null,
        ]);

        return $this->ok(['message' => $suspend ? 'Company suspended.' : 'Company reactivated.', 'status' => $tenant->status]);
    }

    public function destroy(Request $request, string $uuid): JsonResponse
    {
        $this->ensureSuperAdmin($request);

        $tenant = $this->findTenant($uuid);
        $tenantId = $tenant->id;
        $tenant->delete();

        // Soft-delete the workspace's users too, so none is left able to sign in to
        // a company that no longer exists. Without this they stayed "active" against
        // a soft-deleted tenant and every request dead-ended on "No tenant is
        // associated with this account"; now EnsureActiveUser signs them out (401).
        // Records (invoices/payments) are separate rows and are retained.
        $users = User::withoutGlobalScopes()->where('tenant_id', $tenantId)->get();
        foreach ($users as $u) {
            \App\Models\DeviceToken::forgetUser($u->id); // stop mobile pushes
            $u->delete(); // soft delete
        }

        // Deleting the whole company must also stop its Razorpay autopay (bg retries).
        \App\Jobs\CancelTenantAutopay::dispatch($tenantId);

        return $this->ok(['message' => 'Company deleted.']);
    }

    /** Super-admin: add AI credits to a company's wallet. */
    public function addCredits(Request $request, string $uuid, \App\Modules\Billing\Services\CreditService $credits): JsonResponse
    {
        $this->ensureSuperAdmin($request);
        $data = $request->validate(['amount' => ['required', 'integer', 'min:1', 'max:1000000']]);
        $tenant = $this->findTenant($uuid);

        $wallet = $credits->add($tenant->id, (int) $data['amount'], 'admin_topup', 'Admin top-up', $request->user()->id);

        return $this->ok(['message' => "Added {$data['amount']} credits.", 'balance' => $wallet->balance]);
    }

    private function findTenant(string $uuid): Tenant
    {
        return Tenant::where('uuid', $uuid)->firstOrFail();
    }

    private function ensureSuperAdmin(Request $request): void
    {
        abort_unless((bool) $request->user()?->is_super_admin, 403, 'Super admin only.');
    }
}
