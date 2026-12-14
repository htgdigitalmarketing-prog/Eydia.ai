<?php

namespace App\Models;

use App\Support\Concerns\HasUuid;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;

/**
 * A platform-level marketing lead — eydia.ai's OWN prospects captured when
 * someone signs up from a marketing page (Home / GBP / WhatsApp). Managed by a
 * BDM, not by any tenant. Deliberately NOT tenant-scoped (no BelongsToTenant).
 */
class PlatformLead extends Model
{
    use HasFactory, HasUuid, SoftDeletes;

    /** Which marketing page the signup came from. */
    public const SOURCES = ['HOME', 'GBP', 'WHATSAPP', 'OTHER'];

    /** BDM pipeline stages. */
    public const STATUSES = ['NEW', 'CONTACTED', 'FOLLOW_UP', 'INTERESTED', 'CONVERTED', 'LOST'];

    protected $fillable = [
        'name', 'phone', 'email', 'source', 'status',
        'tenant_id', 'user_id', 'assigned_bdm_id',
        'notes', 'last_contacted_at', 'follow_up_at', 'meta',
    ];

    protected $casts = [
        'meta' => 'array',
        'last_contacted_at' => 'datetime',
        'follow_up_at' => 'datetime',
    ];

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class);
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class, 'user_id');
    }

    public function bdm(): BelongsTo
    {
        return $this->belongsTo(User::class, 'assigned_bdm_id');
    }

    /** Normalize a marketing-page tag to one of the known sources. */
    public static function normalizeSource(?string $raw): string
    {
        $s = strtoupper(trim((string) $raw));

        return in_array($s, self::SOURCES, true) ? $s : 'OTHER';
    }
}
