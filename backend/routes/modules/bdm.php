<?php

use App\Modules\Bdm\Controllers\BdmLeadController;
use Illuminate\Support\Facades\Route;

/*
| Platform BDM lead desk. Mounted inside the auth:api group; the `bdm`
| middleware admits BDM users and super admins. PlatformLead is NOT tenant-
| scoped, so EnsureTenant lets BDM/super-admin through without a tenant.
*/
Route::prefix('bdm')->middleware('bdm')->group(function () {
    Route::get('/leads', [BdmLeadController::class, 'index']);
    Route::put('/leads/{uuid}', [BdmLeadController::class, 'update']);
    Route::post('/leads/{uuid}/contacted', [BdmLeadController::class, 'markContacted']);
});
