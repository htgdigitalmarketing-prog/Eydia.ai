<?php

namespace App\Models;

use App\Support\Concerns\HasUuid;
use App\Support\Concerns\TracksBlame;
use App\Support\Scopes\BelongsToTenant;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class Contact extends Model
{
    use BelongsToTenant, HasFactory, HasUuid, SoftDeletes, TracksBlame;

    protected $fillable = [
        'tenant_id', 'wa_id', 'phone', 'name', 'email', 'company', 'tag_list', 'source',
        'lead_status_id', 'assigned_agent_id', 'language', 'country',
        'is_blocked', 'opted_out', 'last_interaction_at', 'meta',
    ];

    // NOTE: tag_list is a plain varchar column (text), so it must NOT be cast to array
    protected $casts = [
        'is_blocked' => 'boolean',
        'opted_out' => 'boolean',
        'last_interaction_at' => 'datetime',
        'meta' => 'array',
    ];

    /** A contact is on the Hot List when the AI has added this tag to contacts.tag_list. */
    public const HOT_TAG = 'Hot';

    /**
     * Filter to contacts whose plain-text tag_list contains ANY of the given tags
     * (exact tag match, normalised the same way the Hot List does). Tags live in the
     * free-text contacts.tag_list column, NOT the contact_tag pivot (which is never
     * populated) — so campaigns/segments must match here.
     */
    public function scopeWithAnyTag(\Illuminate\Database\Eloquent\Builder $query, array $tags): \Illuminate\Database\Eloquent\Builder
    {
        $tags = array_values(array_filter(array_map('trim', $tags), fn ($t) => $t !== ''));
        if ($tags === []) {
            return $query;
        }

        return $query->where(function ($q) use ($tags) {
            foreach ($tags as $tag) {
                // Normalise separators (, ; |) to commas and strip spaces on BOTH
                // sides, then exact-match the tag between commas. LIKE wildcards in
                // the tag are escaped with ~ so a tag of "%" or "_" can never match
                // every contact. (~ is a literal in both MySQL and SQLite string
                // literals, so ESCAPE '~' is portable across them.)
                $needle = '%,' . str_replace(['~', '%', '_'], ['~~', '~%', '~_'], str_replace(' ', '', $tag)) . ',%';
                $q->orWhereRaw(
                    "CONCAT(',', REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(tag_list, ''), ';', ','), '|', ','), ', ', ','), ' ', ''), ',') LIKE ? ESCAPE '~'",
                    [$needle]
                );
            }
        });
    }

    /** Tag names from the plain-text tag_list column ("Hot, Delhi" => ["Hot", "Delhi"]). */
    public function tagNames(): array
    {
        return collect(preg_split('/[,;|]/', (string) $this->tag_list))
            ->map(fn ($t) => trim($t))
            ->filter()
            ->values()
            ->all();
    }

    public function getIsHotAttribute(): bool
    {
        return collect($this->tagNames())
            ->contains(fn ($t) => mb_strtolower($t) === mb_strtolower(self::HOT_TAG));
    }

    /** Priority score the AI gave (1-100, higher = handle first). Older hot tags without a score count as 50. */
    public function getHotScoreAttribute(): int
    {
        if (! $this->is_hot) {
            return 0;
        }

        $score = (int) ($this->meta['hot']['score'] ?? 0);

        return $score > 0 ? min($score, 100) : 50;
    }

    /**
     * SQL: 0 for a normal contact, otherwise the hot priority score (1-100).
     * Used to put hot chats / hot contacts first. $t = the contacts table alias.
     * (No user input is ever placed in this string.)
     */
    public static function hotPrioritySql(string $t = 'contacts'): string
    {
        $isHot = "CONCAT(',', REPLACE(REPLACE(COALESCE({$t}.tag_list, ''), ', ', ','), ' ', ''), ',') LIKE '%," . self::HOT_TAG . ",%'";
        $score = "CAST(COALESCE(JSON_UNQUOTE(JSON_EXTRACT({$t}.meta, '$.hot.score')), 0) AS UNSIGNED)";

        return "CASE WHEN {$isHot} THEN COALESCE(NULLIF({$score}, 0), 50) ELSE 0 END";
    }

    /** Why the AI marked this contact hot (stored in meta.hot). */
    public function getHotReasonAttribute(): ?string
    {
        return $this->meta['hot']['reason'] ?? null;
    }

    public function getHotAtAttribute(): ?string
    {
        return $this->meta['hot']['at'] ?? null;
    }

    public function leadStatus(): BelongsTo
    {
        return $this->belongsTo(LeadStatus::class);
    }

    public function assignedAgent(): BelongsTo
    {
        return $this->belongsTo(User::class, 'assigned_agent_id');
    }

    public function tags(): BelongsToMany
    {
        return $this->belongsToMany(Tag::class, 'contact_tag')->withTimestamps();
    }

    public function customFieldValues(): HasMany
    {
        return $this->hasMany(ContactCustomFieldValue::class);
    }

    public function conversations(): HasMany
    {
        return $this->hasMany(Conversation::class);
    }

    public function messages(): HasMany
    {
        return $this->hasMany(Message::class);
    }
}
