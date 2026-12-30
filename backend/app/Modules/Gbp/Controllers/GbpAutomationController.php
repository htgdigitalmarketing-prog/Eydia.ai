<?php

namespace App\Modules\Gbp\Controllers;

use App\Http\Controllers\Controller;
use App\Models\GbpAutomation;
use App\Models\GbpLocation;
use App\Modules\Gbp\Services\GbpAutomationRunner;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The Automation control centre for a tenant's Google Business Profile: the
 * ON/OFF switches for each AI feature, the content cadence, and the public QR
 * review-assist link. One settings row per tenant.
 */
class GbpAutomationController extends Controller
{
    public function show(Request $request): JsonResponse
    {
        [$automation, $location] = $this->resolve($request);

        return $this->ok($this->payload($automation, $location));
    }

    public function update(Request $request): JsonResponse
    {
        $data = $request->validate([
            'auto_review_replies' => ['sometimes', 'boolean'],
            'auto_posts' => ['sometimes', 'boolean'],
            'auto_photos' => ['sometimes', 'boolean'],
            'qr_review_assist' => ['sometimes', 'boolean'],
            'reply_tone' => ['sometimes', 'string', 'max:120'],
            'post_frequency_days' => ['sometimes', 'integer', 'min:1', 'max:30'],
            'post_queue_target' => ['sometimes', 'integer', 'min:1', 'max:12'],
            // How many AI posts the content plan generates & schedules per week
            // (default 2). Drives the posting cadence so the weekly rate is capped.
            'posts_per_week' => ['sometimes', 'integer', 'min:1', 'max:14'],
            // Brand kit for branded post images.
            'brand' => ['sometimes', 'array'],
            'brand.logo_url' => ['sometimes', 'nullable', 'string', 'max:500'],
            'brand.logo_path' => ['sometimes', 'nullable', 'string', 'max:500'],
            'brand.primary_color' => ['sometimes', 'nullable', 'string', 'max:20'],
            'brand.secondary_color' => ['sometimes', 'nullable', 'string', 'max:20'],
            'brand.tagline' => ['sometimes', 'nullable', 'string', 'max:160'],
            'brand.phone' => ['sometimes', 'nullable', 'string', 'max:40'],
            'brand.email' => ['sometimes', 'nullable', 'string', 'max:120'],
            'brand.website' => ['sometimes', 'nullable', 'string', 'max:200'],
            // Owner's own art-direction prompt for AI post images.
            'brand.image_prompt' => ['sometimes', 'nullable', 'string', 'max:2000'],
        ]);

        [$automation, $location] = $this->resolve($request);
        if (array_key_exists('brand', $data)) {
            $meta = $automation->meta ?? [];
            $meta['brand'] = array_filter(array_merge((array) ($meta['brand'] ?? []), $data['brand']), fn ($v) => $v !== null);
            $automation->meta = $meta;
            unset($data['brand']);
        }
        // Posts-per-week → store it + derive the cadence so the runner never
        // schedules more than this many posts in a week.
        if (array_key_exists('posts_per_week', $data)) {
            $ppw = max(1, min(14, (int) $data['posts_per_week']));
            $meta = $automation->meta ?? [];
            $meta['posts_per_week'] = $ppw;
            $automation->meta = $meta;
            $automation->post_frequency_days = max(1, min(30, (int) ceil(7 / $ppw)));
            unset($data['posts_per_week']);
        }
        $automation->fill($data)->save();

        return $this->ok($this->payload($automation, $location) + ['message' => 'Automation settings saved.']);
    }

    /**
     * Run this tenant's enabled automations right now (the "Run now" button),
     * instead of waiting for the hourly scheduler. Lets the user see AI replies
     * and scheduled posts/photos appear immediately, and surfaces a clear message
     * when no AI provider is configured yet.
     */
    public function runNow(Request $request, GbpAutomationRunner $runner): JsonResponse
    {
        [$automation, $location] = $this->resolve($request);

        if (! $automation->auto_review_replies && ! $automation->auto_posts && ! $automation->auto_photos) {
            return $this->fail('Turn on at least one automation first.', [], 422);
        }

        $result = $runner->run($automation);

        if (($result['skipped'] ?? null) === 'no_ai_provider') {
            return $this->fail('No AI provider is active yet. Go to Settings → AI Provider, add your API key and activate a provider, then try again.', [], 422);
        }

        $parts = [];
        if ($result['replies'] > 0) {
            $parts[] = $result['replies'] . ' review ' . ($result['replies'] === 1 ? 'reply' : 'replies') . ' drafted';
        }
        if ($result['posts'] > 0) {
            $parts[] = $result['posts'] . ' ' . ($result['posts'] === 1 ? 'post' : 'posts') . ' scheduled';
        }
        if ($result['images'] > 0) {
            $parts[] = $result['images'] . ' ' . ($result['images'] === 1 ? 'photo' : 'photos') . ' generated';
        }

        return $this->ok($this->payload($automation, $location) + [
            'ran' => $result,
            'message' => $parts !== []
                ? 'Done: ' . implode(', ', $parts) . '. See them in Posts & Photos / Reviews.'
                : 'Nothing to do right now — the post queue is full and all reviews are already replied to.',
        ]);
    }

    /**
     * Resolve the ACTIVE location (from ?location, else the primary connected one)
     * and its own automation row — so each location keeps completely independent
     * automation settings and Brand Kit. Falls back to a tenant-level row only
     * when the tenant has no connected location yet.
     *
     * @return array{0: GbpAutomation, 1: ?GbpLocation}
     */
    private function resolve(Request $request): array
    {
        $location = null;
        if ($uuid = $request->query('location')) {
            $location = GbpLocation::where('uuid', $uuid)->first();
        }
        $location ??= GbpLocation::visible()->orderByDesc('review_count')->first();

        $automation = $location
            ? GbpAutomation::forLocation($request->user()->tenant_id, $location->id)
            : GbpAutomation::forTenant($request->user()->tenant_id);

        return [$automation, $location];
    }

    private function payload(GbpAutomation $automation, ?GbpLocation $location): array
    {
        $reviewUrl = $location?->meta['review_url'] ?? null;
        $assistUrl = null;
        if ($location && $reviewUrl) {
            $slug = $automation->ensureSlug($location->name);
            $assistUrl = rtrim((string) config('app.url'), '/') . '/review/' . $slug;
        }

        return [
            'automation' => [
                'auto_review_replies' => $automation->auto_review_replies,
                'auto_posts' => $automation->auto_posts,
                'auto_photos' => $automation->auto_photos,
                'qr_review_assist' => $automation->qr_review_assist,
                'reply_tone' => $automation->reply_tone,
                'post_frequency_days' => $automation->post_frequency_days,
                'post_queue_target' => $automation->post_queue_target,
                // Posts per week (default 2) — derived from cadence when not set.
                'posts_per_week' => (int) ($automation->meta['posts_per_week']
                    ?? max(1, (int) round(7 / max(1, $automation->post_frequency_days)))),
                'last_run_at' => $automation->last_run_at?->toIso8601String(),
            ],
            'business' => $location?->name,
            'has_location' => (bool) $location,
            'brand' => (array) ($automation->meta['brand'] ?? []),
            'review_url' => $reviewUrl,
            // When QR review-assist is on and we have a review link, this is the
            // page the QR encodes (AI helps the customer write the review first).
            'assist_url' => $automation->qr_review_assist ? $assistUrl : null,
            'assist_url_preview' => $assistUrl, // always available to preview/test
        ];
    }
}
