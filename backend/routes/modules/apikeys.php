<?php

use App\Modules\ApiKeys\Controllers\ApiKeyController;
use Illuminate\Support\Facades\Route;

/*
| Tenant management of CRM / developer API keys. Mounted inside the authenticated
| (auth:api + tenant) group, so only a signed-in tenant user can create or revoke
| their own keys.
*/
Route::prefix('api-keys')->group(function () {
    Route::get('/', [ApiKeyController::class, 'index']);
    Route::post('/', [ApiKeyController::class, 'store']);
    Route::delete('/{id}', [ApiKeyController::class, 'destroy'])->whereNumber('id');
});
