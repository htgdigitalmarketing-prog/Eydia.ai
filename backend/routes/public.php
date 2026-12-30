<?php

use App\Modules\Gbp\Controllers\MediaController;
use App\Modules\Gbp\Controllers\PublicSiteController;
use App\Modules\Gbp\Controllers\ReviewAssistController;
use Illuminate\Support\Facades\Route;

// Public media (GBP post images, AI photos) served from the public disk:
// eydia.in/media/gbp/… — works without a web-root storage symlink, and Google
// fetches post images from here.
Route::get('/media/{path}', [MediaController::class, 'show'])
    ->where('path', '[A-Za-z0-9/_\-.]+');

// Public, unauthenticated business microsites: eydia.in/site/{slug}
Route::get('/site/{slug}', [PublicSiteController::class, 'show'])
    ->where('slug', '[a-z0-9\-]+');
// "Get a Free Audit" lead form on the microsite — emails the business owner.
Route::post('/site/{slug}/lead', [PublicSiteController::class, 'lead'])
    ->where('slug', '[a-z0-9\-]+')
    ->middleware('throttle:10,1');

// Public AI review-assist page reached by scanning a business QR code:
// eydia.in/review/{slug}
Route::get('/review/{slug}', [ReviewAssistController::class, 'show'])
    ->where('slug', '[a-z0-9\-]+');
Route::post('/review/{slug}/suggest', [ReviewAssistController::class, 'suggest'])
    ->where('slug', '[a-z0-9\-]+')
    ->middleware('throttle:20,1');
// Private feedback (1–3★) captured for the business owner — never posted to Google.
Route::post('/review/{slug}/feedback', [ReviewAssistController::class, 'feedback'])
    ->where('slug', '[a-z0-9\-]+')
    ->middleware('throttle:20,1');
