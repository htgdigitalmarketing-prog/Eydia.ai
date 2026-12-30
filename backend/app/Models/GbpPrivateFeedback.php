<?php

namespace App\Models;

use App\Support\Concerns\HasUuid;
use App\Support\Scopes\BelongsToTenant;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Private QR-review feedback (1–3★) that is kept for the business owner only and
 * never posted to Google. Captured by the public ReviewAssistController.
 */
class GbpPrivateFeedback extends Model
{
    use BelongsToTenant, HasFactory, HasUuid;

    protected $table = 'gbp_private_feedback';

    protected $fillable = [
        'tenant_id', 'gbp_location_id', 'rating', 'comment', 'author_name', 'seen',
    ];

    protected $casts = [
        'rating' => 'integer',
        'seen' => 'boolean',
    ];

    public function location(): BelongsTo
    {
        return $this->belongsTo(GbpLocation::class, 'gbp_location_id');
    }
}
