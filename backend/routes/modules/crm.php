<?php

use App\Modules\ApiKeys\Controllers\CrmApiController;
use Illuminate\Support\Facades\Route;

/*
| Public CRM / developer API (base: /api/v1/crm). Each request is authenticated
| by a tenant API key sent as "Authorization: Bearer <key>" and is automatically
| scoped to that tenant.
*/
Route::get('/ping', [CrmApiController::class, 'ping']);
Route::get('/contacts', [CrmApiController::class, 'contacts']);
Route::post('/contacts', [CrmApiController::class, 'storeContact']);
Route::post('/messages', [CrmApiController::class, 'sendMessage']);
