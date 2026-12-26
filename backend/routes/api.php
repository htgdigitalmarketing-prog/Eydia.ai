<?php

use Illuminate\Support\Facades\Route;

/*
| API v1. Modules register their route groups here as they are built.
| /auth is public (self-contained); everything under the tenant group sits
| behind auth:api + the EnsureTenant middleware.
*/

// Meta/Razorpay webhooks live in routes/webhooks.php and are deliberately not throttled.
Route::prefix('v1')->middleware('throttle:api')->group(function () {
    Route::get('/health', fn() => response()->json(['success' => true, 'data' => ['status' => 'ok']]));

    // Key-guarded post-deploy hook (no SSH needed): clears caches + migrates.
    Route::match(['get', 'post'], '/system/deploy', [\App\Modules\System\Controllers\SystemController::class, 'deploy']);

    // Key-guarded self-diagnostics: shows why login / the app returns a 500.
    Route::get('/system/diagnostics', [\App\Modules\System\Controllers\SystemController::class, 'diagnostics']);

    // Public media endpoint (UUID is unguessable, safe without auth)
    Route::get('/whatsapp/media/{uuid}', [\App\Modules\WhatsApp\Controllers\InboxController::class, 'media'])
        ->middleware('throttle:60,1');

    // Public pricing for the marketing landing page (no auth).
    Route::get('/public/plans', [\App\Modules\Billing\Controllers\PublicPlansController::class, 'index'])
        ->middleware('throttle:60,1');

    // Public "Our Clients" list for the landing page (no auth).
    Route::get('/public/clients', function () {
        $clients = \App\Models\Client::where('is_active', true)
            ->orderBy('sort_order')->orderBy('id')
            ->get()
            ->map(fn ($c) => ['name' => $c->name, 'logo_url' => $c->logo_url, 'website' => $c->website]);

        return response()->json(['success' => true, 'data' => ['clients' => $clients]]);
    })->middleware('throttle:60,1');

    // Public "Our Work" portfolio for the landing page (no auth).
    Route::get('/public/work', function () {
        $items = \App\Models\WorkItem::where('is_active', true)
            ->orderBy('category')->orderBy('sort_order')->orderBy('id')
            ->get()
            ->map(fn ($w) => [
                'title' => $w->title, 'category' => $w->category, 'image_url' => $w->image_url,
                'link' => $w->link, 'description' => $w->description,
            ]);

        return response()->json(['success' => true, 'data' => ['items' => $items]]);
    })->middleware('throttle:60,1');

    // Public website / footer contact details for the landing pages (no auth).
    Route::get('/public/site-settings', function () {
        return response()->json([
            'success' => true,
            'data' => ['site_settings' => \App\Models\SiteSetting::current()->toPublicArray()],
        ]);
    })->middleware('throttle:60,1');

    // Public mobile app config (forced-update + maintenance switch).
    Route::get('/app/config', [\App\Modules\Mobile\Controllers\AppConfigController::class, 'index'])
        ->middleware('throttle:60,1');

    // Auth module (public + auth:api-protected endpoints).
    require __DIR__ . '/modules/auth.php';

    // Public CRM / developer API — authenticated by a tenant API key (Bearer
    // token), NOT the app login. Tenant scoping is applied from the key's owner.
    Route::prefix('crm')->middleware(['apikey:crm', 'throttle:120,1'])->group(function () {
        require __DIR__ . '/modules/crm.php';
    });

    // Authenticated, tenant-scoped module routes mount here.
    Route::middleware(['auth:api', 'active', 'tenant'])->group(function () {
        Route::get('/ping', fn() => response()->json([
            'success' => true,
            'data' => ['pong' => true, 'tenant_id' => auth()->user()->tenant_id],
        ]));

        // Reachable without an active plan, so a tenant can buy one or ask for help.
        require __DIR__ . '/modules/billing.php';
        require __DIR__ . '/modules/support.php';
        require __DIR__ . '/modules/apikeys.php';
        require __DIR__ . '/modules/admin.php';
        require __DIR__ . '/modules/bdm.php';
        require __DIR__ . '/modules/devices.php';

        // Freemium: these modules are reachable without a plan so a client can
        // connect, sync and EXPLORE their dashboards. Each file gates only its
        // PAID actions (create/send/publish/edit) behind the 'plan' / 'feature'
        // middleware internally — viewing and connecting stay free.
        require __DIR__ . '/modules/whatsapp.php';
        require __DIR__ . '/modules/contacts.php';
        require __DIR__ . '/modules/templates.php';
        require __DIR__ . '/modules/campaigns.php';
        require __DIR__ . '/modules/automations.php';
        require __DIR__ . '/modules/chatbot.php';
        require __DIR__ . '/modules/gbp.php';

        Route::middleware('plan')->group(function () {
            require __DIR__ . '/modules/assistant.php';
            require __DIR__ . '/modules/ai.php';
            require __DIR__ . '/modules/analytics.php';
            require __DIR__ . '/modules/agents.php';
            require __DIR__ . '/modules/team.php';
            require __DIR__ . '/modules/social.php';

            // JayVisionX unified dashboards (plan-feature gated inside each file).
            require __DIR__ . '/modules/leads.php';
            require __DIR__ . '/modules/seo.php';
            require __DIR__ . '/modules/ads.php';
            require __DIR__ . '/modules/invoicing.php';
        });
    });
});
