<?php

use App\Modules\Auth\Controllers\AuthController;
use App\Modules\Auth\Controllers\GoogleAuthController;
use App\Modules\Gbp\Controllers\GbpOAuthController;
use App\Modules\Leads\Controllers\MetaLeadsController;
use Illuminate\Support\Facades\Route;

/*
| Auth module routes. Mounted under /api/v1/auth by routes/api.php.
| Public endpoints are rate-limited; the rest sit behind auth:api.
*/

Route::prefix('auth')->group(function () {
    Route::middleware('throttle:25,1')->group(function () {
        Route::post('/register', [AuthController::class, 'register']);
        Route::post('/login', [AuthController::class, 'login']);
        Route::post('/forgot-password', [AuthController::class, 'forgotPassword']);
        Route::post('/reset-password', [AuthController::class, 'resetPassword']);
        // Native Google sign-in (Android SDK sends an ID token). Public like login.
        Route::post('/google', [GoogleAuthController::class, 'native']);
        // Refresh is public so an EXPIRED token (still inside the refresh window)
        // can be renewed — the token is read from the Authorization header.
        Route::post('/refresh', [AuthController::class, 'refresh']);
        // One-time web login hand-off public landing (for in-app payments).
        Route::get('/mobile-login/{code}', [\App\Modules\Auth\Controllers\MobileAuthController::class, 'mobileLogin']);
    });

    // Mobile-OTP login — throttled PER PHONE NUMBER (not just per IP) so a shared
    // Wi-Fi doesn't block multiple people; the OtpService adds a resend cooldown.
    Route::middleware('throttle:otp')->group(function () {
        Route::post('/otp/request', [AuthController::class, 'requestOtp']);
        Route::post('/otp/verify', [AuthController::class, 'verifyOtp']);
    });

    // Google OAuth (browser redirect flow — public, no auth:api).
    Route::get('/google/redirect', [GoogleAuthController::class, 'redirect']);
    Route::get('/google/callback', [GoogleAuthController::class, 'callback']);

    // Google Business Profile "connect account" callback (public browser
    // redirect; the tenant is carried in the signed state, not the session).
    Route::get('/gbp/callback', [GbpOAuthController::class, 'callback']);

    // Meta Lead Ads "connect" callback (public browser redirect).
    Route::get('/meta-leads/callback', [MetaLeadsController::class, 'callback']);

    Route::middleware(['auth:api', 'active'])->group(function () {
        Route::get('/me', [AuthController::class, 'me']);
        Route::put('/profile', [AuthController::class, 'updateProfile']);
        Route::post('/change-password', [AuthController::class, 'changePassword']);
        Route::post('/logout', [AuthController::class, 'logout']);
        // One-time signed web-login link (open the web billing page already signed in).
        Route::post('/web-session', [\App\Modules\Auth\Controllers\MobileAuthController::class, 'webSession']);
        // Account deletion (Google Play requirement).
        Route::delete('/account', [\App\Modules\Auth\Controllers\MobileAuthController::class, 'deleteAccount']);
    });
});
