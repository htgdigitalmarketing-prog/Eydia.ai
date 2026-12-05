<?php

use App\Modules\Billing\Controllers\BillingController;
use App\Modules\Billing\Controllers\CreditController;
use App\Modules\Billing\Controllers\LocationAddonController;
use Illuminate\Support\Facades\Route;

// AI credit balance + usage ledger (reachable without an active plan).
Route::get('/credits', [CreditController::class, 'index']);

// Buyable credit packs + Razorpay top-up.
Route::get('/credits/packs', [CreditController::class, 'packs']);
Route::post('/credits/packs/{uuid}/order', [CreditController::class, 'orderPack']);
Route::post('/credits/packs/confirm', [CreditController::class, 'confirmPack']);

// Buy extra GBP location slots (one-time Razorpay). Reachable without a plan so a
// client who is at their location limit can top up and connect more.
Route::get('/locations/addon', [LocationAddonController::class, 'info']);
Route::post('/locations/addon/order', [LocationAddonController::class, 'order']);
Route::post('/locations/addon/confirm', [LocationAddonController::class, 'confirm']);

Route::prefix('billing')->group(function () {
    Route::get('/', [BillingController::class, 'overview']);
    Route::get('/plans', [BillingController::class, 'plans']);
    Route::post('/quote', [BillingController::class, 'quote']);
    Route::get('/wallet', [BillingController::class, 'wallet']);
    Route::get('/invoices', [BillingController::class, 'invoices']);
    Route::post('/subscribe', [BillingController::class, 'subscribe']);
    Route::post('/order', [BillingController::class, 'createOrder']);
    Route::post('/verify', [BillingController::class, 'verifyPayment']);
    // Autopay (recurring Razorpay subscription / mandate).
    Route::post('/subscribe-auto', [BillingController::class, 'subscribeAuto']);
    Route::post('/verify-subscription', [BillingController::class, 'verifySubscription']);
});
