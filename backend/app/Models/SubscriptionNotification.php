<?php

namespace App\Models;

use App\Support\Concerns\HasUuid;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * An in-app subscription notification. `audience` decides who sees it:
 *   - admin  → the super admin (all clients)
 *   - client → the tenant named by tenant_id (own subscription only)
 *
 * NOTE: this model is intentionally NOT tenant-scoped, because the super admin
 * must read notifications across all tenants. Client reads MUST filter by
 * audience='client' AND tenant_id = the authenticated tenant (enforced in the
 * controller) so one client can never see another's notifications.
 */
class SubscriptionNotification extends Model
{
    use HasFactory, HasUuid;

    protected $fillable = [
        'tenant_id', 'subscription_id', 'audience', 'event',
        'title', 'body', 'data', 'period_end', 'read_at',
    ];

    protected $casts = [
        'data' => 'array',
        'period_end' => 'date',
        'read_at' => 'datetime',
    ];

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class);
    }

    public function subscription(): BelongsTo
    {
        return $this->belongsTo(Subscription::class);
    }
}
