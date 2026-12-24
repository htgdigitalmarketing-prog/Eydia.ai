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
     * Meta block, return ['code','message','at'] — otherwise null. Used to pause
     * the chatbot (so it stops wasting AI credits on sends that will fail) and to
     * show one clear banner in the inbox instead of a red error on every bubble.
     */
    public function accountBlock(): ?array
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

        return [
            'code' => (string) $last->error_code,
            'message' => $last->error_message
                ?: \App\Modules\WhatsApp\Support\MetaErrorMapper::message((int) $last->error_code),
            'at' => $last->created_at?->toIso8601String(),
        ];
    }
}
