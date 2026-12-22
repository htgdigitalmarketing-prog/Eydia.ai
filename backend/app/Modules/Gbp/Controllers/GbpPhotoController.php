<?php

namespace App\Modules\Gbp\Controllers;

use App\Http\Controllers\Controller;
use App\Models\GbpLocation;
use App\Models\GbpPhoto;
use App\Models\Integration;
use App\Modules\Billing\Services\CreditService;
use App\Modules\Chatbot\Services\AiReplyService;
use App\Modules\Gbp\Services\GoogleGbpProvider;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Google Business Profile photos (media). Stored per location; publishing pushes
 * the image to Google via the Business Profile media API (Google fetches the
 * bytes from the image URL, so it must be publicly reachable).
 */
class GbpPhotoController extends Controller
{
    public function __construct(
        private readonly AiReplyService $ai,
        private readonly CreditService $credits,
    ) {}

    /** AI-generate a short photo caption from a topic (ReviewFlow §10). Credit-gated ('ai_caption'). */
    public function caption(Request $request): JsonResponse
    {
        $data = $request->validate([
            'topic' => ['required', 'string', 'max:300'],
            'location' => ['nullable', 'string'],
        ]);

        $tenantId = $request->user()->tenant_id;
        if ($tenantId && ! $this->credits->canAfford($tenantId, 'ai_caption')) {
            return $this->fail('You are out of AI credits (' . $this->credits->cost('ai_caption') . ' needed). Top up or upgrade your plan.', ['credits' => ['insufficient']], 402, 'credits_insufficient');
        }

        $business = ! empty($data['location'])
            ? (GbpLocation::where('uuid', $data['location'])->value('name') ?: 'our business')
            : (GbpLocation::visible()->orderByDesc('review_count')->value('name') ?: 'our business');

        $system = 'You write a single short, friendly caption (max 255 characters) for a Google Business Profile photo. Plain text, at most one emoji, no hashtags.';
        $user = "Business: {$business}. Photo is about: {$data['topic']}. Write the caption only.";

        $text = $this->ai->classify($system, [['role' => 'user', 'content' => $user]]);
        $source = 'ai';

        if (! $text) {
            $source = 'fallback';
            $text = mb_substr("{$data['topic']} at {$business}", 0, 255);
        } else {
            $text = mb_substr(trim($text), 0, 255);
            $this->credits->deduct($tenantId, $request->user()->id, 'ai_caption', 'AI GBP photo caption');
        }

        return $this->ok(['text' => $text, 'source' => $source, 'credits' => $tenantId ? $this->credits->balance($tenantId) : null]);
    }

    public function index(Request $request): JsonResponse
    {
        $query = GbpPhoto::query()->with('location:id,uuid,name')->latest();
        if ($loc = $request->query('location')) {
            $query->whereHas('location', fn ($q) => $q->where('uuid', $loc));
        }

        if ($request->filled('page') || $request->filled('per_page')) {
            $perPage = min(50, max(1, (int) $request->query('per_page', 20)));
            $p = $query->paginate($perPage);

            return $this->ok([
                'photos' => collect($p->items())->map(fn (GbpPhoto $photo) => $this->arr($photo))->all(),
                'meta' => ['total' => $p->total(), 'per_page' => $p->perPage(), 'current_page' => $p->currentPage(), 'last_page' => $p->lastPage()],
            ]);
        }

        return $this->ok(['photos' => $query->limit(200)->get()->map(fn (GbpPhoto $p) => $this->arr($p))->all()]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'location' => ['required', 'string'],
            // Accept either a hosted URL or a base64 data: URI (AI Studio sends the
            // generated image as a data URI); it is normalised/hosted below.
            'image_url' => ['required', 'string', 'max:3000000'],
            'caption' => ['nullable', 'string', 'max:255'],
            'category' => ['nullable', 'in:COVER,PROFILE,LOGO,EXTERIOR,INTERIOR,PRODUCT,AT_WORK,FOOD_AND_DRINK,TEAMS,ADDITIONAL'],
            'schedule_at' => ['nullable', 'date'],
        ]);
        $location = GbpLocation::where('uuid', $data['location'])->firstOrFail();

        $imageUrl = $this->normalizeImageUrl($data['image_url']);

        $scheduledAt = ! empty($data['schedule_at']) ? \Illuminate\Support\Carbon::parse($data['schedule_at']) : null;

        $photo = GbpPhoto::create([
            'tenant_id' => $request->user()->tenant_id,
            'gbp_location_id' => $location->id,
            'image_url' => $imageUrl,
            'caption' => $data['caption'] ?? null,
            'category' => $data['category'] ?? 'ADDITIONAL',
            'status' => ($scheduledAt && $scheduledAt->isFuture()) ? 'SCHEDULED' : 'DRAFT',
            'scheduled_at' => $scheduledAt,
        ]);

        return $this->ok(['photo' => $this->arr($photo->load('location'))], 201);
    }

    /**
     * Accept a hosted image URL or a base64 data: URI. A data URI (what AI Studio
     * sends) is saved to the public disk and its hosted URL returned, so Google
     * only ever receives a real URL.
     */
    private function normalizeImageUrl(?string $imageUrl): string
    {
        $imageUrl = trim((string) $imageUrl);
        if ($imageUrl === '') {
            throw \Illuminate\Validation\ValidationException::withMessages([
                'image_url' => ['An image is required.'],
            ]);
        }
        if (str_starts_with($imageUrl, 'data:')) {
            $hosted = app(\App\Modules\Gbp\Services\GbpAiService::class)->hostDataUri($imageUrl);
            if (! $hosted) {
                throw \Illuminate\Validation\ValidationException::withMessages([
                    'image_url' => ['The image could not be saved. Please try again.'],
                ]);
            }

            return $hosted;
        }
        if (! filter_var($imageUrl, FILTER_VALIDATE_URL) || mb_strlen($imageUrl) > 1024) {
            throw \Illuminate\Validation\ValidationException::withMessages([
                'image_url' => ['Enter a valid image URL (or upload a file).'],
            ]);
        }

        return $imageUrl;
    }

    public function publish(Request $request, string $uuid, GoogleGbpProvider $provider): JsonResponse
    {
        $photo = GbpPhoto::where('uuid', $uuid)->firstOrFail();
        $integration = $this->connected();

        if (! $integration || ! $photo->location?->google_location_id) {
            return $this->fail('Connect your Google Business Profile to publish photos to Google.', [], 422);
        }

        $name = $provider->uploadPhoto($integration, $photo->location->google_location_id, $photo->image_url, $photo->category);
        if (! $name) {
            $photo->update(['status' => 'FAILED']);

            return $this->fail($provider->getLastError() ?? 'Could not publish the photo to Google.', [], 502);
        }

        $photo->update(['status' => 'PUBLISHED', 'google_media_name' => $name, 'published_at' => now()]);

        return $this->ok(['photo' => $this->arr($photo->fresh('location'))]);
    }

    public function destroy(string $uuid): JsonResponse
    {
        GbpPhoto::where('uuid', $uuid)->firstOrFail()->delete();

        return $this->ok(['message' => 'Photo deleted.']);
    }

    private function connected(): ?Integration
    {
        $i = Integration::where('provider', Integration::GOOGLE_GBP)->first();

        return $i && $i->isConnected() ? $i : null;
    }

    private function arr(GbpPhoto $p): array
    {
        return [
            'id' => $p->uuid,
            'location' => $p->location ? ['id' => $p->location->uuid, 'name' => $p->location->name] : null,
            'image_url' => $p->image_url,
            'caption' => $p->caption,
            'category' => $p->category,
            'status' => $p->status,
            'published_at' => $p->published_at?->toIso8601String(),
            'scheduled_at' => $p->scheduled_at?->toIso8601String(),
            'created_at' => $p->created_at?->toIso8601String(),
        ];
    }
}
