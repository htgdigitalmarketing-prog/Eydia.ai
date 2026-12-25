<?php

namespace App\Models;

use App\Support\Concerns\HasUuid;
use App\Support\Concerns\TracksBlame;
use App\Support\Scopes\BelongsToTenant;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class WhatsappPhoneNumber extends Model
{
    use BelongsToTenant, HasFactory, HasUuid, SoftDeletes, TracksBlame;

    protected $fillable = [
        'tenant_id', 'whatsapp_business_account_id', 'phone_number_id',
        'display_phone_number', 'verified_name', 'quality_rating',
        'throughput_level', 'messaging_limit_tier', 'code_verification_status',
        'name_status', 'status', 'is_default', 'is_registered', 'meta',
    ];

    protected $casts = [
        'is_default' => 'boolean',
        'is_registered' => 'boolean',
        'meta' => 'array',
    ];

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class);
    }

    public function businessAccount(): BelongsTo
    {
        return $this->belongsTo(WhatsappBusinessAccount::class, 'whatsapp_business_account_id');
    }

    public function conversations(): HasMany
    {
        return $this->hasMany(Conversation::class);
    }

    /**
     * Meta error codes that block EVERY outgoing message from this number
     * (account-level), not just a single message — billing/payment, account
     * restriction, policy block, expired/insufficient token, access denied.
     * While any of these is the latest send outcome, nothing (manual, campaign
     * or chatbot) will reach Meta until the owner fixes it in WhatsApp Manager.
     */
    public const ACCOUNT_BLOCK_CODES = ['131042', '131031', '368', '190', '200', '131005'];

    /**
     * If this number's most recent outbound message failed with an account-level
     * Meta block, return ['code','message','at'] — otherwise null.
     *
     * @param int|null $freshMinutes When given, only report a block if that failure
     *   happened within the last N minutes. The chatbot passes this so that, once
     *   the owner fixes Meta billing, it RETRIES on its own after the window (rather
     *   than staying paused forever — it would otherwise never send a new message to
     *   clear the stale "last send failed" state → deadlock). The inbox banner calls
     *   it with no window, so it stays visible to the admin until sending recovers.
     */
    public function accountBlock(?int $freshMinutes = null): ?array
    {
        $last = Message::withoutGlobalScopes()
            ->where('whatsapp_phone_number_id', $this->id)
            ->where('direction', 'outbound')
            ->orderByDesc('id')
            ->first(['status', 'error_code', 'error_message', 'created_at']);

        if (! $last || $last->status !== 'failed'
            || ! in_array((string) $last->error_code, self::ACCOUNT_BLOCK_CODES, true)) {
            return null;
        }

        // Self-healing retry window for the chatbot: treat an old failure as "worth
        // trying again" so a fixed account recovers without a manual send.
        if ($freshMinutes !== null && $last->created_at
            && $last->created_at->lt(now()->subMinutes($freshMinutes))) {
            return null;
        }

        return [
            'code' => (string) $last->error_code,
            'message' => $last->error_message
                ?: \App\Modules\WhatsApp\Support\MetaErrorMapper::message((int) $last->error_code),
            'at' => $last->created_at?->toIso8601String(),
        ];
    }
}
