<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Gates the platform BDM (Business Development Manager) area. A BDM works
 * eydia.ai's own marketing leads and has no tenant. Super admins pass too, so
 * the platform owner can see the same lead desk.
 */
class EnsureBdm
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();

        if (! $user || ! ($user->is_bdm || $user->is_super_admin)) {
            return response()->json(['success' => false, 'message' => 'This action is unauthorized.'], 403);
        }

        return $next($request);
    }
}
