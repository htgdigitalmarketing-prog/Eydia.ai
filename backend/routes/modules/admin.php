<?php

use App\Modules\Admin\Controllers\AiSettingsController;
use App\Modules\Admin\Controllers\BdmUserController;
use App\Modules\Admin\Controllers\CompanyController;
use App\Modules\Admin\Controllers\CreditPackController;
use App\Modules\Admin\Controllers\PlanController;
use App\Modules\Admin\Controllers\SettingsController;
use App\Modules\Admin\Controllers\SubscriptionController;
use Illuminate\Support\Facades\Route;

// Platform super-admin: manage companies (tenants) and subscription plans.
Route::prefix('admin')->middleware('super_admin')->group(function () {
    // Subscription management (overview cards, table, history, actions, settings).
    Route::get('/subscriptions/overview', [SubscriptionController::class, 'overview']);
    Route::get('/subscriptions/export', [SubscriptionController::class, 'export']);
    Route::get('/subscriptions/notification-settings', [SubscriptionController::class, 'settings']);
    Route::put('/subscriptions/notification-settings', [SubscriptionController::class, 'updateSettings']);
    Route::get('/subscriptions', [SubscriptionController::class, 'index']);
    Route::get('/subscriptions/{uuid}/history', [SubscriptionController::class, 'history']);
    Route::post('/subscriptions/{uuid}/remind', [SubscriptionController::class, 'remind']);
    Route::post('/subscriptions/{uuid}/extend', [SubscriptionController::class, 'extend']);
    Route::post('/subscriptions/{uuid}/renew', [SubscriptionController::class, 'renew']);
    // Admin notification bell.
    Route::get('/notifications', [SubscriptionController::class, 'notifications']);
    Route::get('/notifications/unread-count', [SubscriptionController::class, 'unreadCount']);
    Route::post('/notifications/read-all', [SubscriptionController::class, 'readAll']);
    Route::post('/notifications/{uuid}/read', [SubscriptionController::class, 'markRead']);

    Route::get('/companies', [CompanyController::class, 'index']);
    Route::post('/companies', [CompanyController::class, 'store']);
    Route::put('/companies/{uuid}', [CompanyController::class, 'update']);
    Route::post('/companies/{uuid}/toggle', [CompanyController::class, 'toggle']);

    // Platform-wide payment history (all companies).
    Route::get('/payments', [CompanyController::class, 'payments']);
    Route::post('/companies/{uuid}/plan', [CompanyController::class, 'assignPlan']);
    Route::post('/companies/{uuid}/location-limit', [CompanyController::class, 'setLocationLimit']);
    // Turn the one-click GBP Lead Automation funnel ON/OFF for a company.
    Route::post('/companies/{uuid}/lead-flow', [CompanyController::class, 'setLeadFlow']);
    // Reset a company's connected GBP locations back to 0 (frees all slots).
    Route::post('/companies/{uuid}/reset-locations', [CompanyController::class, 'resetLocations']);
    // "View as" — open a company's dashboard from the admin panel.
    Route::post('/companies/{uuid}/impersonate', [CompanyController::class, 'impersonate']);
    Route::post('/companies/{uuid}/credits', [CompanyController::class, 'addCredits']);
    Route::get('/companies/{uuid}/users', [CompanyController::class, 'users']);
    Route::post('/companies/{uuid}/users/{userUuid}/reset-password', [CompanyController::class, 'resetUserPassword']);
    Route::delete('/companies/{uuid}', [CompanyController::class, 'destroy']);

    // Platform BDM logins (manage the sales team that works marketing leads).
    Route::get('/bdms', [BdmUserController::class, 'index']);
    Route::post('/bdms', [BdmUserController::class, 'store']);
    Route::put('/bdms/{uuid}', [BdmUserController::class, 'update']);
    Route::delete('/bdms/{uuid}', [BdmUserController::class, 'destroy']);

    Route::get('/plans', [PlanController::class, 'index']);
    Route::post('/plans', [PlanController::class, 'store']);
    Route::put('/plans/{uuid}', [PlanController::class, 'update']);
    Route::post('/plans/{uuid}/toggle', [PlanController::class, 'toggle']);
    Route::delete('/plans/{uuid}', [PlanController::class, 'destroy']);

    // Buyable AI credit packs (platform-wide).
    Route::get('/credit-packs', [CreditPackController::class, 'index']);
    Route::post('/credit-packs', [CreditPackController::class, 'store']);
    Route::put('/credit-packs/{uuid}', [CreditPackController::class, 'update']);
    Route::post('/credit-packs/{uuid}/toggle', [CreditPackController::class, 'toggle']);
    Route::delete('/credit-packs/{uuid}', [CreditPackController::class, 'destroy']);

    Route::get('/settings', [SettingsController::class, 'show']);
    Route::put('/settings', [SettingsController::class, 'update']);

    // Public website / footer contact details (email, phone, address, socials).
    Route::get('/site-settings', [\App\Modules\Admin\Controllers\SiteSettingController::class, 'show']);
    Route::put('/site-settings', [\App\Modules\Admin\Controllers\SiteSettingController::class, 'update']);

    // Pricing: per-cycle discounts + launch offer countdown.
    Route::get('/billing-settings', [\App\Modules\Admin\Controllers\BillingSettingsController::class, 'show']);
    Route::put('/billing-settings', [\App\Modules\Admin\Controllers\BillingSettingsController::class, 'update']);

    // Coupons.
    Route::get('/coupons', [\App\Modules\Admin\Controllers\CouponController::class, 'index']);
    Route::post('/coupons', [\App\Modules\Admin\Controllers\CouponController::class, 'store']);
    Route::put('/coupons/{uuid}', [\App\Modules\Admin\Controllers\CouponController::class, 'update']);
    Route::delete('/coupons/{uuid}', [\App\Modules\Admin\Controllers\CouponController::class, 'destroy']);

    // AI provider configuration (select provider + key + model, activate, test).
    Route::get('/ai-insights', [\App\Modules\Admin\Controllers\AiInsightsController::class, 'index']);

    // "Our Clients" — public landing-page client logos.
    Route::get('/clients', [\App\Modules\Admin\Controllers\ClientController::class, 'index']);
    Route::post('/clients', [\App\Modules\Admin\Controllers\ClientController::class, 'store']);
    Route::post('/clients/upload-logo', [\App\Modules\Admin\Controllers\ClientController::class, 'uploadLogo']);
    Route::put('/clients/{uuid}', [\App\Modules\Admin\Controllers\ClientController::class, 'update']);
    Route::delete('/clients/{uuid}', [\App\Modules\Admin\Controllers\ClientController::class, 'destroy']);

    // "Our Work" — public landing-page portfolio, grouped by category.
    Route::get('/work', [\App\Modules\Admin\Controllers\WorkItemController::class, 'index']);
    Route::post('/work', [\App\Modules\Admin\Controllers\WorkItemController::class, 'store']);
    Route::put('/work/{uuid}', [\App\Modules\Admin\Controllers\WorkItemController::class, 'update']);
    Route::delete('/work/{uuid}', [\App\Modules\Admin\Controllers\WorkItemController::class, 'destroy']);
    Route::get('/ai-settings', [AiSettingsController::class, 'show']);
    Route::put('/ai-settings', [AiSettingsController::class, 'update']);
    Route::post('/ai-settings/test', [AiSettingsController::class, 'test']);
    Route::post('/ai-settings/test-image', [AiSettingsController::class, 'testImage']);
});
