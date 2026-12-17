<?php

namespace App\Modules\ApiKeys\Controllers;

use App\Support\Http\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Routing\Controller;

/**
 * Tenant-facing management of CRM / developer API keys. A key is a Sanctum
 * personal access token with the "crm" ability, owned by the signed-in user.
 * The plaintext key is shown ONCE on creation and never stored in readable form.
 */
class ApiKeyController extends Controller
{
    use ApiResponse;

    /** API key management is restricted to the platform super admin. */
    private function guardSuperAdmin(Request $request): void
    {
        abort_unless((bool) $request->user()?->is_super_admin, 403, 'API key management is available to the platform admin only.');
    }

    /** List the signed-in user's API keys (never the secret — only metadata). */
    public function index(Request $request): JsonResponse
    {
        $this->guardSuperAdmin($request);

        $keys = $request->user()->tokens()
            ->orderByDesc('created_at')
            ->get()
            ->map(fn ($t) => [
                'id' => $t->id,
                'name' => $t->name,
                'last_used_at' => $t->last_used_at?->toIso8601String(),
                'created_at' => $t->created_at?->toIso8601String(),
                // A short, non-secret hint so users can tell keys apart.
                'masked' => 'eydia_••••' . substr((string) $t->token, -4),
            ]);

        return $this->ok(['keys' => $keys]);
    }

    /** Create a new API key and return the plaintext ONCE. */
    public function store(Request $request): JsonResponse
    {
        $this->guardSuperAdmin($request);

        $data = $request->validate([
            'name' => ['required', 'string', 'max:60'],
        ]);

        $user = $request->user();

        // Keep it sane: cap the number of live keys per account.
        if ($user->tokens()->count() >= 20) {
            return $this->fail('You already have the maximum number of API keys (20). Delete an unused key first.', [], 422);
        }

        $token = $user->createToken($data['name'], ['crm']);

        return $this->ok([
            'id' => $token->accessToken->id,
            'name' => $token->accessToken->name,
            // Shown once — the customer must copy it now.
            'key' => $token->plainTextToken,
            'created_at' => $token->accessToken->created_at?->toIso8601String(),
        ], 201);
    }

    /** Revoke (permanently delete) one of the user's API keys. */
    public function destroy(Request $request, int $id): JsonResponse
    {
        $this->guardSuperAdmin($request);

        $deleted = $request->user()->tokens()->where('id', $id)->delete();

        if (! $deleted) {
            return $this->fail('API key not found.', [], 404);
        }

        return $this->ok(['message' => 'API key revoked.']);
    }
}
