<?php

namespace App\Modules\AiMedia\Controllers;

use App\Http\Controllers\Controller;
use App\Models\AiMedia;
use App\Modules\Billing\Services\CreditService;
use App\Modules\Chatbot\Services\AiReplyService;
use App\Modules\Gbp\Services\GbpAiService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * AI Media generation (ReviewFlow §22): text-to-image via Gemini's image model.
 * Results are stored per tenant as base64 data URIs. Credit-gated
 * ('ai_media_generate'); when no Gemini key is set we store a labelled SVG
 * placeholder instead of charging credits, so the feature still demonstrates.
 */
class AiMediaController extends Controller
{
    public function __construct(
        private readonly AiReplyService $ai,
        private readonly CreditService $credits,
        private readonly GbpAiService $gbpAi,
    ) {}

    public function index(Request $request): JsonResponse
    {
        // AI Studio is per-location: show the active location's library only.
        $locId = $this->activeLocationId($request);
        $media = AiMedia::query()
            ->when($locId, fn ($q) => $q->where('gbp_location_id', $locId))
            ->latest()->limit(100)->get();

        return $this->ok(['media' => $media->map(fn (AiMedia $m) => $this->arr($m))->all()]);
    }

    /** The ACTIVE GBP location id (from ?location=, else the primary connected one). */
    private function activeLocationId(Request $request): ?int
    {
        if ($uuid = $request->query('location')) {
            if ($id = \App\Models\GbpLocation::where('uuid', $uuid)->value('id')) {
                return $id;
            }
        }

        return \App\Models\GbpLocation::visible()->orderByDesc('review_count')->value('id');
    }

    public function generate(Request $request): JsonResponse
    {
        $data = $request->validate([
            'prompt' => ['required', 'string', 'max:1000'],
            'image' => ['nullable', 'image', 'mimes:jpg,jpeg,png,webp', 'max:10240'],
        ]);

        $tenantId = $request->user()->tenant_id;
        if ($tenantId && ! $this->credits->canAfford($tenantId, 'ai_media_generate')) {
            return $this->fail(
                'You are out of AI credits (' . $this->credits->cost('ai_media_generate') . ' needed). Top up or upgrade your plan to continue.',
                ['credits' => ['insufficient']],
                402,
                'credits_insufficient',
            );
        }

        // Optional reference image — the AI "sees" it and builds on it.
        $refBytes = $refMime = null;
        if ($request->hasFile('image')) {
            $file = $request->file('image');
            $refBytes = file_get_contents($file->getRealPath());
            $refMime = $file->getMimeType();
        }

        // Turn the user's short description into a professional, business-aware
        // art-direction prompt so the output looks like an agency creative made
        // for THIS business — not a generic/simple image. We keep the original
        // prompt for display and send the enriched one to the model.
        $location = \App\Models\GbpLocation::find($this->activeLocationId($request));
        $enriched = $this->marketingPrompt($data['prompt'], $location);

        $image = $this->ai->generateImage($enriched, $refBytes, $refMime);
        $source = $image ? 'ai' : 'fallback';
        $reason = $image ? null : $this->ai->getLastError();

        // When the paid AI image models are unavailable (no key, depleted credits,
        // unverified account…), still deliver a REAL, professional branded graphic
        // composed locally (no API cost) — business name + the prompt as headline +
        // brand colours — instead of a blank placeholder.
        if (! $image && $location) {
            $brand = $this->brandFor($location);
            $composed = $this->gbpAi->composeMarketingDataUri($location, $this->headline($data['prompt']), $brand);
            if ($composed) {
                $image = $composed;
                $source = 'branded';
                $reason = $reason
                    ? 'Made a branded graphic for your business instead. (AI photo models unavailable — ' . $reason . ')'
                    : null;
            }
        }

        if (! $image) {
            $image = $this->placeholder($data['prompt']);
        }

        $media = AiMedia::create([
            'created_by' => $request->user()->id,
            'gbp_location_id' => $this->activeLocationId($request), // belongs to the active location
            'type' => 'image',
            'prompt' => $data['prompt'],
            'image_data' => $image,
            'model' => $source === 'ai' ? config('services.gemini.image_model') : null,
            'source' => $source,
        ]);

        // Charge once a REAL image was produced (AI photo or locally-composed
        // branded graphic) — never for the blank placeholder.
        if (($source === 'ai' || $source === 'branded') && $tenantId) {
            $this->credits->deduct($tenantId, $request->user()->id, 'ai_media_generate', 'AI image generation');
        }

        return $this->ok([
            'media' => $this->arr($media),
            'source' => $source,
            'reason' => $reason,
            'credits' => $tenantId ? $this->credits->balance($tenantId) : null,
        ], 201);
    }

    /**
     * Suggest a ready-to-use creative for the active business: a post caption +
     * a business-tailored image prompt the user can then generate an image from.
     * Free (one short text call) — the paid step is the image generation.
     */
    public function suggest(Request $request): JsonResponse
    {
        $data = $request->validate([
            'theme' => ['sometimes', 'nullable', 'string', 'max:32'],
        ]);

        $location = \App\Models\GbpLocation::find($this->activeLocationId($request));
        if (! $location) {
            return $this->fail('Connect your Google Business Profile first so suggestions match your business.', [], 422);
        }

        $suggestion = $this->gbpAi->suggestCreative($location, $data['theme'] ?? null);
        if ($suggestion === null) {
            return $this->fail(
                $this->ai->getLastError() ?? 'AI is not available right now. Add a provider key in Settings → AI Provider and try again.',
                [], 422,
            );
        }

        return $this->ok([
            'caption' => $suggestion['caption'],
            'image_prompt' => $suggestion['image_prompt'],
        ]);
    }

    public function destroy(string $uuid): JsonResponse
    {
        AiMedia::where('uuid', $uuid)->firstOrFail()->delete();

        return $this->ok(['message' => 'Media deleted.']);
    }

    private function arr(AiMedia $m): array
    {
        return [
            'id' => $m->uuid,
            'type' => $m->type,
            'prompt' => $m->prompt,
            'image_data' => $m->image_data,
            'model' => $m->model,
            'source' => $m->source,
            'created_at' => $m->created_at?->toIso8601String(),
        ];
    }

    /** The active location's brand kit (per-location, else tenant default). */
    private function brandFor(\App\Models\GbpLocation $location): array
    {
        $tenantId = $location->tenant_id;
        $brand = (array) (\App\Models\GbpAutomation::forLocation($tenantId, $location->id)->meta['brand'] ?? []);
        if ($brand === []) {
            $brand = (array) (\App\Models\GbpAutomation::forTenant($tenantId)->meta['brand'] ?? []);
        }

        return $brand;
    }

    /**
     * A short, clean headline for the composed graphic — strips instruction cruft
     * ("Create a…", sizes, style directives) so the poster doesn't show the user's
     * raw prompt text.
     */
    private function headline(string $prompt): string
    {
        $t = trim(preg_split('/[\r\n]+/', trim($prompt))[0] ?? '');
        if ($t === '') {
            $t = trim($prompt);
        }
        // Drop a leading instruction verb/clause.
        $t = (string) preg_replace('/^(please\s+)?(create|design|make|generate|draw|produce|build|craft)\s+(me\s+)?(a|an|the)?\s*/i', '', $t);
        // Drop size/format noise like "1080x1080", "1:1", "square".
        $t = (string) preg_replace('/\b\d{3,4}\s*[x×]\s*\d{3,4}\b/i', '', $t);
        $t = (string) preg_replace('/\b1\s*:\s*1\b/i', '', $t);
        // Cut at the first style directive / second sentence.
        $t = (string) (preg_split('/\.\s|,?\s*(use|with|featuring|including|in\s+warm|in\s+a)\b/i', $t)[0] ?? $t);
        $t = trim($t, " ,.-–—");
        if ($t === '') {
            $t = trim($prompt);
        }
        // Capitalise the first letter for a cleaner look.
        $t = mb_strtoupper(mb_substr($t, 0, 1)) . mb_substr($t, 1);

        return mb_strimwidth($t, 0, 80, '…');
    }

    /**
     * Compose a professional, business-aware image-generation prompt from the
     * customer's short description plus the active location's details, so the
     * result reads like a polished digital-marketing-agency creative made for
     * THIS business instead of a plain, generic image.
     */
    private function marketingPrompt(string $userPrompt, ?\App\Models\GbpLocation $loc): string
    {
        $about = [];
        if ($loc) {
            $name = trim((string) $loc->name);
            if ($name !== '') {
                $about[] = "the business \"{$name}\"";
            }
            if ($cat = trim((string) ($loc->category ?? ''))) {
                $about[] = "industry: {$cat}";
            }
            if ($city = $this->cityOf($loc)) {
                $about[] = "location: {$city}";
            }
            $desc = trim((string) ($loc->meta['description'] ?? ''));
            if ($desc !== '') {
                $about[] = 'about the business: ' . mb_strimwidth($desc, 0, 160, '…');
            }
        }
        $ctx = $about ? (' Business context — ' . implode('; ', $about) . '.') : '';

        return 'Create a professional, high-end MARKETING visual, designed like a modern digital-marketing agency creative.'
            . $ctx
            . ' Subject requested by the customer: ' . trim($userPrompt) . '.'
            . ' Style: clean, premium composition with a strong focal point, balanced professional lighting, a modern on-brand colour palette, crisp and realistic (or sleek flat design where that suits the subject),'
            . ' social-media ready in a square 1:1 frame, with tasteful negative space for text.'
            . ' Any text in the image must be perfectly spelled and clearly legible. No watermark, no stock-photo feel, no clutter.';
    }

    /** Best-effort city from the location's address ("…, City, State"). */
    private function cityOf(\App\Models\GbpLocation $loc): ?string
    {
        $addr = trim((string) ($loc->address ?? ''));
        if ($addr === '') {
            return null;
        }
        $parts = array_values(array_filter(array_map('trim', explode(',', $addr))));
        $n = count($parts);

        return $n >= 2 ? $parts[$n - 2] : ($parts[0] ?? null);
    }

    /** A labelled SVG placeholder (base64 data URI) when image AI is unavailable. */
    private function placeholder(string $prompt): string
    {
        $hue = crc32($prompt) % 360;
        $label = htmlspecialchars(mb_strimwidth($prompt, 0, 60, '…'), ENT_QUOTES);
        $svg = <<<SVG
<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640">
  <rect width="640" height="640" fill="hsl({$hue},55%,55%)"/>
  <text x="50%" y="46%" fill="white" font-family="sans-serif" font-size="26" text-anchor="middle">AI image placeholder</text>
  <text x="50%" y="54%" fill="rgba(255,255,255,0.85)" font-family="sans-serif" font-size="18" text-anchor="middle">{$label}</text>
</svg>
SVG;

        return 'data:image/svg+xml;base64,' . base64_encode($svg);
    }
}
