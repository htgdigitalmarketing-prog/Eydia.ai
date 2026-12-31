<?php

namespace App\Models;

use App\Support\Concerns\HasUuid;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * A manual subscription change made by the super admin (audit trail). Not
 * tenant-scoped — the super admin reads it across tenants; the controller
 * filters by tenant when showing a single client's history.
 */
class SubscriptionAuditLog extends Model
{
    use HasFactory, HasUuid;

    protected $fillable = [
        'tenant_id', 'subscription_id', 'action', 'details', 'performed_by',
    ];

    protected $casts = [
        'details' => 'array',
    ];

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class);
    }
}
