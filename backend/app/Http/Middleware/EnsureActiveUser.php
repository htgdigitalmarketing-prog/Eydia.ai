<?php

namespace App\Http\Middleware;

use App\Support\Http\ApiResponse;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Runs after auth:api on every authenticated request (including /auth/me).
 * A user whose status is not "active" (suspended/disabled) — or whose account was
 * soft-deleted — is refused with 401 so the mobile app signs them out immediately.
 * Reactivating the user (status back to "active") restores access on the next call.
 */
class EnsureActiveUser
{
    use ApiResponse;

    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();

        if ($user !== null && (! $user->isActive() || $user->trashed())) {
            auth('api')->logout();

            return $this->fail('This account is no longer active.', [], 401, 'account_inactive');
        }

        return $next($request);
    }
}
