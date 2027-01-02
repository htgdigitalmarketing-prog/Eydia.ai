<?php

namespace App\Http\Middleware;

use App\Support\Http\ApiResponse;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Runs after auth:api. Guarantees the caller has a resolvable tenant context and
 * that the tenant is not suspended. Tenant is ALWAYS the authenticated user's
 * tenant — never taken from the request. Super admins (tenant_id null) pass
 * through; their access is governed by the admin guard/policies instead.
 */
class EnsureTenant
{
    use ApiResponse;

    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();

        if ($user === null) {
            return $this->fail('Unauthenticated.', [], 401);
        }

        // Super admin and platform BDM operate outside a single tenant.
        if ($user->is_super_admin || $user->is_bdm) {
            return $next($request);
        }

        // Read the tenant fresh from the DB rather than a possibly-cached relation:
        // suspension must be enforced against current state, not a stale copy.
        // withTrashed so a soft-deleted workspace is still detected (and refused)
        // rather than silently read as "no tenant".
        $tenant = $user->tenant_id !== null ? $user->tenant()->withTrashed()->first() : null;

        // No workspace, or its workspace was deleted → the account is unusable.
        // Sign out cleanly (like EnsureActiveUser) instead of dead-ending every
        // request on a 403; the app logs the user out and shows the login screen.
        if ($tenant === null || $tenant->trashed()) {
            auth('api')->logout();

            return $this->fail('This account is no longer active.', [], 401, 'account_inactive');
        }

        if ($tenant->isSuspended()) {
            return $this->fail('This account is suspended. Please contact support.', [], 403);
        }

        // Make the resolved tenant available to downstream handlers.
        $request->attributes->set('tenant', $tenant);

        return $next($request);
    }
}
