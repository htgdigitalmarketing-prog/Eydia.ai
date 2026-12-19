<?php

namespace App\Modules\ApiKeys\Controllers;

use App\Models\Tenant;
use App\Models\User;
use App\Support\Http\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Routing\Controller;
use Laravel\Sanctum\PersonalAccessToken;

/**
 * Super-admin management of per-customer CRM / developer API keys.
 *
 * A key is a Sanctum personal access token with the "crm" ability, created ON
 * BEHALF OF a chosen customer — the token is owned by that customer's OWNER user
 * (the first/"tenant-owner" user of the tenant). Because the CRM middleware
 * (AuthenticateApiKey) binds that owner user to the request, the tenant global
 * scope then limits every CRM query to that customer's tenant — so a key only
 * ever exposes that one customer's own data, never another tenant's.
 *
 * The plaintext key is shown ONCE on creation and never stored in readable form.
 * Only the platform super admin can create, list or revoke these keys.
 */
class ApiKeyController extends Controller
{
    use ApiResponse;

    /** API key management is restricted to the platform super admin. */
    private function guardSuperAdmin(Request $request): void
    {
        abort_unless((bool) $request->user()?->is_super_admin, 403, 'API key management is available to the platform admin only.');
    }

    /**
     * List every customer CRM key (metadata only — never the secret), newest
     * first, each labelled with the customer it belongs to.
     */
    public function index(Request $request): JsonResponse
    {
        $this->guardSuperAdmin($request);

        $tokens = PersonalAccessToken::query()
            ->where('tokenable_type', User::class)
            ->orderByDesc('created_at')
            ->get()
            // Only CRM-scoped keys belong to this feature.
            ->filter(fn (PersonalAccessToken $t) => $t->can('crm'));

        // Resolve each token's customer (owner user -> tenant) in as few queries
        // as possible.
        $userIds = $tokens->pluck('tokenable_id')->unique()->all();
        $users = User::withoutGlobalScopes()->whereIn('id', $userIds)->get()->keyBy('id');
        $tenantIds = $users->pluck('tenant_id')->filter()->unique()->all();
        $tenants = Tenant::whereIn('id', $tenantIds)->get()->keyBy('id');

        $keys = $tokens->map(function (PersonalAccessToken $t) use ($users, $tenants) {
            $owner = $users->get($t->tokenable_id);
            $tenant = $owner && $owner->tenant_id ? $tenants->get($owner->tenant_id) : null;

            return [
                'id' => $t->id,
                'name' => $t->name,
                'company' => $tenant?->company_name ?? $tenant?->name ?? ($owner?->is_super_admin ? 'Platform (admin)' : '—'),
                'company_id' => $tenant?->uuid ?? (string) ($tenant?->id ?? ''),
                'owner_email' => $owner?->email,
                'last_used_at' => $t->last_used_at?->toIso8601String(),
                'created_at' => $t->created_at?->toIso8601String(),
                // A short, non-secret hint so keys can be told apart.
                'masked' => 'eydia_••••' . substr((string) $t->token, -4),
            ];
        })->values();

        return $this->ok(['keys' => $keys]);
    }

    /**
     * Create a new CRM key for a specific customer and return the plaintext ONCE.
     * Body: { name, company_id } — company_id is the tenant (uuid or id) from the
     * companies list; the key is bound to that tenant's owner user.
     */
    public function store(Request $request): JsonResponse
    {
        $this->guardSuperAdmin($request);

        $data = $request->validate([
            'name' => ['required', 'string', 'max:60'],
            'company_id' => ['required', 'string', 'max:64'],
        ]);

        $tenant = $this->resolveTenant($data['company_id']);
        if (! $tenant) {
            return $this->fail('Customer not found. Pick a customer from the list.', [], 422);
        }

        // The customer's owner = the first user of the tenant (the "tenant-owner").
        $owner = User::withoutGlobalScopes()
            ->where('tenant_id', $tenant->id)
            ->orderBy('id')
            ->first();

        if (! $owner) {
            return $this->fail('This customer has no owner account yet, so a key cannot be created.', [], 422);
        }

        // Keep it sane: cap the number of live keys per customer.
        if ($owner->tokens()->where('abilities', 'like', '%"crm"%')->count() >= 20) {
            return $this->fail('This customer already has the maximum number of API keys (20). Revoke an unused key first.', [], 422);
        }

        $token = $owner->createToken($data['name'], ['crm']);

        return $this->ok([
            'id' => $token->accessToken->id,
            'name' => $token->accessToken->name,
            'company' => $tenant->company_name ?? $tenant->name,
            // Shown once — copy it now and give it to the customer.
            'key' => $token->plainTextToken,
            'created_at' => $token->accessToken->created_at?->toIso8601String(),
        ], 201);
    }

    /** Revoke (permanently delete) any customer CRM key by id. */
    public function destroy(Request $request, int $id): JsonResponse
    {
        $this->guardSuperAdmin($request);

        $token = PersonalAccessToken::query()
            ->where('tokenable_type', User::class)
            ->where('id', $id)
            ->first();

        if (! $token || ! $token->can('crm')) {
            return $this->fail('API key not found.', [], 404);
        }

        $token->delete();

        return $this->ok(['message' => 'API key revoked.']);
    }

    /** Resolve a tenant from the companies-list id (uuid first, numeric id fallback). */
    private function resolveTenant(string $companyId): ?Tenant
    {
        $tenant = Tenant::where('uuid', $companyId)->first();
        if (! $tenant && ctype_digit($companyId)) {
            $tenant = Tenant::find((int) $companyId);
        }

        return $tenant;
    }
}
