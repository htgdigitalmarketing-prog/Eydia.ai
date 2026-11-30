<?php

namespace App\Models;

use App\Support\Concerns\HasUuid;
use App\Support\Scopes\BelongsToTenant;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ChatbotRule extends Model
{
    use BelongsToTenant, HasFactory, HasUuid;

    protected $fillable = [
        'tenant_id', 'chatbot_id', 'keyword', 'match_type', 'response_text',
        'buttons', 'response_type', 'template_name', 'media_url', 'set_tag', 'set_stage',
        'notify_agent', 'priority', 'is_active',
    ];

    protected $casts = [
        'is_active' => 'boolean',
        'notify_agent' => 'boolean',
        'buttons' => 'array',
        'priority' => 'integer',
    ];

    public function chatbot(): BelongsTo
    {
        return $this->belongsTo(Chatbot::class);
    }
}
