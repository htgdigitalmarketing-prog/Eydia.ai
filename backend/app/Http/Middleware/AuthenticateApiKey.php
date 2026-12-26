<?php

namespace App\Http\Middleware;

use App\Support\Http\ApiResponse;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Laravel\Sanctum\PersonalAccessToken;
use Symfony\Component\HttpFoundation\Response;

/**
 * Authenticates a request by a tenant API key (a Sanctum personal access token
 * passed as a Bearer token). On success it binds the token's user to the request
 * and the default guard, so the tenant global scope (which reads auth()->user())
 * constrains every query to that tenant — exactly like a normal logged-in call.
 *
 * This powers the CRM / developer API: a customer generates a key in the app and
 * their own CRM calls /api/v1/crm/* with "Authorization: Bearer <key>".
 */
class AuthenticateApiKey
{
    use ApiResponse;

    public function handle(Request $request, Closure $next, ?string $ability = null): Response
    {
        $bearer = $request->bearerToken();
        if (! $bearer) {
            return $this->fail('Missing API key. Send it as: Authorization: Bearer <key>.', [], 401);
        }

        $token = PersonalAccessToken::findToken($bearer);
        if (! $token) {
            return $this->fail('Invalid or revoked API key.', [], 401);
        }

        // Optional per-route ability check (all CRM keys carry the "crm" ability).
        if ($ability !== null && ! $token->can($ability)) {
            return $this->fail('This API key is not allowed to perform this action.', [], 403);
        }

        $user = $token->tokenable;
        if (! $user) {
            return $this->fail('Invalid API key.', [], 401);
        }

        // A suspended / disabled / deleted user keeps no API access.
        if (! method_exists($user, 'isActive') || ! $user->isActive() || (method_exists($user, 'trashed') && $user->trashed())) {
            return $this->fail('This account is no longer active.', [], 401);
        }

        // The company (tenant) behind the key must be active too — a suspended or
        // deleted company's key must stop working (mirrors EnsureTenant).
        if ($user->tenant_id !== null) {
            $tenant = \App\Models\Tenant::withoutGlobalScopes()->find($user->tenant_id);
            if ($tenant === null || $tenant->trashed() || $tenant->isSuspended()) {
                return $this->fail('This company is not active. Please contact support.', [], 403);
            }
        }

        // Bind the user to the request + default guard so tenant scoping works.
        $request->setUserResolver(fn () => $user);
        Auth::guard('api')->setUser($user);

        // Record usage (best-effort; never blocks the request).
        try {
            $token->forceFill(['last_used_at' => now()])->save();
        } catch (\Throwable $e) {
            // ignore
        }

        return $next($request);
    }
}
