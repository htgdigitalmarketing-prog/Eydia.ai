<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * Super-admin subscription reminder settings. Singleton (id = 1). Platform-wide,
 * not tenant-scoped.
 */
class SubscriptionSetting extends Model
{
    protected $fillable = [
        'reminder_days', 'whatsapp_enabled', 'whatsapp_phone_uuid',
        'whatsapp_template', 'whatsapp_language',
    ];

    protected $casts = [
        'reminder_days' => 'array',
        'whatsapp_enabled' => 'boolean',
    ];

    public const DEFAULT_REMINDER_DAYS = [15, 7, 3, 1];

    public static function current(): self
    {
        return static::firstOrCreate(['id' => 1], [
            'reminder_days' => self::DEFAULT_REMINDER_DAYS,
            'whatsapp_enabled' => false,
            'whatsapp_language' => 'en',
        ]);
    }

    /** Clean, sorted (desc) list of reminder-day thresholds. */
    public function reminderDays(): array
    {
        $days = is_array($this->reminder_days) ? $this->reminder_days : self::DEFAULT_REMINDER_DAYS;
        $days = array_values(array_unique(array_filter(array_map('intval', $days), fn ($d) => $d > 0 && $d <= 90)));
        rsort($days);

        return $days ?: self::DEFAULT_REMINDER_DAYS;
    }
}
