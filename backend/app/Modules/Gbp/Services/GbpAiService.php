<?php

namespace App\Modules\Gbp\Services;

use App\Models\GbpLocation;
use App\Modules\Chatbot\Services\AiReplyService;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

/**
 * The AI behind the Google Business Profile automation:
 *   • rewrite the "from the business" description, optimised for local SEO;
 *   • plan a batch of varied posts to schedule;
 *   • generate + host an image for a post.
 *
 * All calls reuse the shared AiReplyService (Gemini/Anthropic) and return null/
 * empty when no provider is configured, so callers can degrade gracefully.
 */
class GbpAiService
{
    public function __construct(private readonly AiReplyService $ai) {}

    public function configured(): bool
    {
        return $this->ai->configuredProviders() !== [];
    }

    private ?string $imageError = null;

    /** The last provider/API error, so callers can explain WHY nothing came back. */
    public function lastError(): ?string
    {
        return $this->imageError ?: $this->ai->getLastError();
    }

    /** SEO-optimised "from the business" description. Null when AI is unavailable. */
    public function rewriteDescription(GbpLocation $location, array $keywords = []): ?string
    {
        $kw = $keywords !== []
            ? ' Target keywords (use naturally, no stuffing): ' . implode(', ', $keywords) . '.'
            : '';

        $system = 'You are a local-SEO copywriter for Google Business Profiles. Write a compelling '
            . '"from the business" description: 1–2 short paragraphs, about 600–750 characters, with '
            . 'natural local keywords, the city, and the main services, ending in a soft call to action. '
            . 'Plain text only — no markdown, no hashtags, no quotes around the text.';
        $user = 'Write the description.' . $this->facts($location) . $kw;

        $text = $this->ai->classify($system, [['role' => 'user', 'content' => $user]]);

        return $text ? trim($text) : null;
    }

    /**
     * Plan N varied posts as [{title, type, summary}]. Empty when AI unavailable.
     *
     * @return array<int, array{title:string, type:string, summary:string}>
     */
    /**
     * Professional post themes a customer can pick for the AI content plan / AI
     * Studio. Each maps to a short art-direction instruction for the model.
     */
    public const THEMES = [
        'PROMO' => 'a promotional special offer or discount that drives bookings/sales',
        'NEW' => 'a new product, service or feature launch announcement',
        'SEASONAL' => 'a festive / seasonal post tied to the current season or an upcoming Indian festival',
        'TESTIMONIAL' => 'a customer success / testimonial style post that builds trust (based on the rating/reviews)',
        'SERVICE' => 'a spotlight on one core service or product and the value it delivers',
        'TIP' => 'a helpful tip or educational insight relevant to the customers of this business',
        'ANNOUNCEMENT' => 'a business update / announcement (hours, new location, milestone, etc.)',
        'EVENT' => 'an upcoming event, workshop or limited-time happening',
    ];

    /** The art-direction line for a chosen theme, or '' for an auto mix. */
    private function themeInstruction(?string $theme): string
    {
        $theme = strtoupper(trim((string) $theme));

        return $theme !== '' && isset(self::THEMES[$theme]) ? self::THEMES[$theme] : '';
    }

    public function planPosts(GbpLocation $location, int $count, array $keywords = [], ?string $theme = null): array
    {
        $kw = $keywords !== []
            ? ' Weave in these themes/keywords where natural: ' . implode(', ', $keywords) . '.'
            : '';

        $themeLine = $this->themeInstruction($theme);
        $typeDirective = $themeLine !== ''
            ? " EVERY post must be built around this theme: {$themeLine}. Pick the single best matching post type for it."
            : ' Mix the post types (STANDARD updates, OFFER, EVENT) for variety.';

        $system = 'You are a senior social-media marketing manager writing Google Business Profile content for a paying client. '
            . 'Write polished, professional, conversion-focused posts — a strong hook first line, a concrete benefit or offer, '
            . 'and a clear call to action. No generic filler, no "we are happy to", no clichés. Return ONLY JSON.';
        $user = "Create {$count} professional Google Business Profile posts for this business." . $this->facts($location) . $kw
            . $typeDirective
            . ' Each summary must be under 700 characters, scannable, plain text, with a few tasteful emojis, '
            . 'and MUST end with a final line of 3–5 relevant, SEO-friendly local hashtags '
            . '(based on the business, its category and city), e.g. "#CityService #LocalBusiness". '
            . 'Return {"posts":[{"title":"short label","type":"STANDARD|OFFER|EVENT","summary":"the post body incl. hashtags"}]}.';

        $parsed = $this->json($system, $user, 1400);
        $posts = is_array($parsed) && ! empty($parsed['posts']) && is_array($parsed['posts']) ? $parsed['posts'] : [];

        $tags = $this->hashtagsFor($location);
        $out = [];
        foreach ($posts as $p) {
            $summary = trim((string) ($p['summary'] ?? ''));
            if ($summary === '') {
                continue;
            }
            // Guarantee SEO hashtags even if the model left them out.
            if ($tags !== '' && ! str_contains($summary, '#')) {
                $summary .= "\n\n" . $tags;
            }
            $type = strtoupper((string) ($p['type'] ?? 'STANDARD'));
            if (! in_array($type, ['STANDARD', 'OFFER', 'EVENT', 'ALERT'], true)) {
                $type = 'STANDARD';
            }
            $out[] = [
                'title' => trim((string) ($p['title'] ?? '')),
                'type' => $type,
                'summary' => Str::limit($summary, 1480, ''),
            ];
        }

        return array_slice($out, 0, $count);
    }

    /**
     * Suggest ONE ready-to-use creative for this business (AI Studio): a short
     * post caption and a detailed, business-tailored image prompt the image model
     * can turn into a matching marketing visual. Optionally constrained to a
     * theme. Returns ['caption' => string, 'image_prompt' => string] or null.
     */
    public function suggestCreative(GbpLocation $location, ?string $theme = null): ?array
    {
        $themeLine = $this->themeInstruction($theme);
        $themeDirective = $themeLine !== ''
            ? " The idea must be {$themeLine}."
            : ' Pick the single highest-impact idea for this business right now.';

        $system = 'You are a senior creative director at a digital marketing agency. '
            . 'Return ONLY JSON.';
        $user = 'Propose one high-converting social-media post idea for this business.' . $this->facts($location)
            . $themeDirective
            . ' Return {"caption":"a polished, ready-to-post caption — a strong hook, a concrete benefit or offer, '
            . 'a clear call to action, a few tasteful emojis, and a final line of 3–5 local SEO hashtags",'
            . '"image_prompt":"a vivid, detailed art-direction brief (30–60 words) for a 1:1 marketing graphic that '
            . 'matches the caption — describe the subject, scene, mood, colours and leave clear space for a short headline; '
            . 'do NOT mention the business name or ask for logos"}.';

        $parsed = $this->json($system, $user, 900);
        if (! is_array($parsed)) {
            return null;
        }
        $caption = trim((string) ($parsed['caption'] ?? ''));
        $imagePrompt = trim((string) ($parsed['image_prompt'] ?? ''));
        if ($imagePrompt === '' && $caption === '') {
            return null;
        }
        // Guarantee hashtags on the caption.
        $tags = $this->hashtagsFor($location);
        if ($caption !== '' && $tags !== '' && ! str_contains($caption, '#')) {
            $caption .= "\n\n" . $tags;
        }

        return [
            'caption' => Str::limit($caption, 1480, ''),
            'image_prompt' => Str::limit($imagePrompt, 600, ''),
        ];
    }

    /**
     * Analyse a business and plan a complete, optimised Business Information set:
     * an SEO description, "from the business" highlights, local service-area city
     * and keyword labels. Used to auto-set-up the profile the moment a Google
     * location is connected. Null when AI is unavailable.
     *
     * @return array{description:string, highlights:array<int,string>, keywords:array<int,string>, service_area:array<int,string>}|null
     */
    public function autoProfile(GbpLocation $location): ?array
    {
        $city = $this->cityOf($location);

        $groups = implode(', ', GbpProfileService::ATTRIBUTE_GROUPS);

        $system = 'You are a senior local-SEO consultant setting up a Google Business Profile end to end. '
            . 'Return ONLY JSON.';
        $user = 'Plan the best, most complete Business Information for this business.' . $this->facts($location)
            . ' Return {"description":"a compelling \"from the business\" description, 2–3 paragraphs, '
            . '900–1100 characters (detailed but genuine), weaving in natural local keywords, the city, the main '
            . 'services/products, what makes it trusted, and ending with a soft call to action; plain text only '
            . '(no markdown/hashtags/quotes)",'
            . '"highlights":["5–7 short selling points / services, 2–4 words each"],'
            . '"keywords":["6–10 local SEO keywords a customer would search, lowercase"],'
            . '"service_area":["up to 5 nearby areas/cities this business serves"],'
            . '"attributes":{' . '"<group>":["2–4 realistic attributes a customer cares about"]'
            . '}}. For "attributes" use ONLY these group names where they genuinely fit this business type: '
            . $groups . '. Skip a group that does not apply. Keep each attribute short and factual.';

        $parsed = $this->json($system, $user, 1600);
        if (! is_array($parsed) || empty($parsed['description'])) {
            return null;
        }

        $clean = fn ($v) => array_values(array_filter(array_map(
            fn ($x) => trim((string) $x),
            is_array($v) ? $v : []
        )));

        $serviceArea = $clean($parsed['service_area'] ?? []);
        if ($serviceArea === [] && $city) {
            $serviceArea = [$city];
        }

        // Keep only attribute groups Google's editor knows about.
        $attributes = [];
        foreach ((array) ($parsed['attributes'] ?? []) as $group => $items) {
            if (in_array($group, GbpProfileService::ATTRIBUTE_GROUPS, true)) {
                $vals = array_slice($clean($items), 0, 6);
                if ($vals !== []) {
                    $attributes[$group] = $vals;
                }
            }
        }

        return [
            'description' => trim((string) $parsed['description']),
            'highlights' => array_slice($clean($parsed['highlights'] ?? []), 0, 8),
            'keywords' => array_slice($clean($parsed['keywords'] ?? []), 0, 10),
            'service_area' => array_slice($serviceArea, 0, 5),
            'attributes' => $attributes,
        ];
    }

    private function cityOf(GbpLocation $location): ?string
    {
        $meta = $location->meta ?? [];

        return ($meta['service_area'][0] ?? null) ?: GbpProfileService::cityFromAddress($location->address);
    }

    /** 3–5 SEO-friendly hashtags built from the business name, category and city. */
    public function hashtagsFor(GbpLocation $location): string
    {
        $meta = $location->meta ?? [];
        $city = ($meta['service_area'][0] ?? null) ?: GbpProfileService::cityFromAddress($location->address);

        $tags = [];
        foreach ([$location->category, $location->name, $city] as $source) {
            $slug = preg_replace('/[^A-Za-z0-9]/', '', (string) $source);
            if ($slug !== '') {
                $tags[] = '#' . $slug;
            }
        }
        if ($city) {
            $tags[] = '#' . preg_replace('/[^A-Za-z0-9]/', '', $city) . 'Business';
        }
        $tags[] = '#LocalBusiness';

        return implode(' ', array_slice(array_values(array_unique($tags)), 0, 5));
    }

    /** An owner's reply to a customer review, in the chosen tone. Null when AI is off. */
    public function replyToReview(GbpLocation $location, int $rating, ?string $comment, string $tone): ?string
    {
        $business = $location->name ?: 'our business';
        $system = "You are the owner of \"{$business}\" replying to a Google review. "
            . "Write ONE short reply (2–3 sentences), {$tone} in tone. Thank the customer, be specific and human, "
            . 'never robotic. For a negative review, apologise sincerely and offer to make it right. Plain text only.';
        $user = $rating . '-star review'
            . ($comment ? ": \"{$comment}\"" : ' (no comment).')
            . ' Write the owner\'s reply.';

        $text = $this->ai->classify($system, [['role' => 'user', 'content' => $user]]);

        return $text ? trim($text) : null;
    }

    /**
     * A natural, first-person review a customer could post, from their star
     * rating and a few words about their experience. Used by the QR review-assist
     * page. Null when AI is unavailable.
     */
    public function customerReview(GbpLocation $location, int $rating, ?string $notes): ?string
    {
        $business = $location->name ?: 'this business';
        $cat = $location->category ? " ({$location->category})" : '';
        $system = 'You help a happy customer put their experience into words for a Google review. '
            . 'Write it in the FIRST PERSON as the customer, 2–3 sentences, warm, specific and genuine, '
            . 'matching the star rating. Plain text only, no quotes, no hashtags, no emojis unless natural.';
        $user = "Business: {$business}{$cat}. Rating the customer gave: {$rating}/5."
            . ($notes ? " What they mentioned: \"{$notes}\"." : '')
            . ' Write the review as the customer would.';

        $text = $this->ai->classify($system, [['role' => 'user', 'content' => $user]]);

        return $text ? trim($text) : null;
    }

    /** Generate an image for a post and host it on the public disk; returns a URL or null. */
    public function generatePostImage(string $prompt): ?string
    {
        $this->imageError = null;
        $dataUri = $this->ai->generateImage($prompt);
        if (! $dataUri || ! str_starts_with($dataUri, 'data:')) {
            $this->imageError = $this->ai->getLastError() ?: 'AI did not return an image.';

            return null;
        }

        return $this->storeDataUri($dataUri);
    }

    /**
     * Generate a BRANDED, square social-media marketing graphic for a post —
     * designed like a professional agency creative (bold headline, icons, brand
     * colours, a contact footer) with the business's logo placed in it when a
     * brand kit is configured. Falls back to a plain image when no brand is set.
     *
     * @param  array<string,mixed>  $brand  logo_url/logo_path, primary_color, secondary_color, tagline, phone, email, website
     */
    public function generateBrandedPostImage(GbpLocation $location, string $headline, array $brand = [], int $variation = -1, bool $allowPaidDesign = true): ?string
    {
        $this->imageError = null;

        // 1) BEST LOOK + CORRECT BRANDING. Ask a paid model (OpenAI / Gemini) for
        //    a full, premium designed poster — headline and graphics — but tell it
        //    NOT to draw any logo or contact details (image models invent fake
        //    logos and garble phone/website). Then we STAMP the EXACT uploaded
        //    logo on top and a contact bar with the real phone/website, so the
        //    design looks agency-made while the branding stays pixel-perfect.
        //    $variation rotates the art direction + palette so a batch of posts
        //    each look DISTINCT (not the same cartoon character / same colour).
        if ($allowPaidDesign && $this->ai->hasImageKey()) {
            $designBytes = $this->aiDesignBytes($location, $headline, $brand, $variation);
            if ($designBytes !== null) {
                $stamped = $this->stampBrand($location, $brand, $designBytes);
                if ($stamped !== null) {
                    return $this->storeDataUri($stamped);
                }
            }
        }

        // 2) FALLBACK (no paid key, or the paid design failed). Generate a clean
        //    text-free background from whatever engine is available (incl. the
        //    free one) and lay the exact logo, headline and contact over a white
        //    info panel — correct branding guaranteed, no garbled AI text.
        // When paid design isn't allowed (e.g. media credits exhausted), skip the
        // scene engine and compose a branded gradient card locally — free, and it
        // guarantees the post is never text-only.
        $bgBytes = $allowPaidDesign ? $this->aiSceneBytes($location, $headline, $brand, $variation) : null;
        $composed = $this->composeBrandedImage($location, $headline, $brand, $bgBytes);
        if ($composed !== null) {
            return $this->storeDataUri($composed);
        }

        $this->imageError = $this->ai->getLastError() ?: 'AI did not return an image.';

        return null;
    }

    /**
     * A full, premium AI-designed marketing poster (headline + graphics) as raw
     * bytes, deliberately WITHOUT any logo or contact text — those are stamped on
     * afterwards with the exact brand assets. Returns null when no image engine
     * produced a design.
     */
    /**
     * Distinct art directions so a batch of posts doesn't all look the same
     * (no repeated cartoon mascot, no identical "people + laptop + charts").
     *
     * @var array<int,string>
     */
    private const POST_ART_STYLES = [
        'a photorealistic lifestyle photograph relevant to the business (a real scene, natural lighting) — no illustration, no cartoon, no mascot',
        'a bold TYPOGRAPHIC poster where large expressive type is the hero on a vibrant solid or gradient background, with only minimal supporting graphics',
        'a clean modern FLAT-DESIGN illustration of the actual product, service or setting (NOT generic office people with a laptop), using simple shapes and icons',
        'a striking photorealistic CLOSE-UP of the key product / dish / service with shallow depth of field and rich colour',
        'an ABSTRACT geometric composition of shapes, gradients and patterns — no people, no characters',
        'a stylish DUOTONE / gradient treatment with one clear focal subject and generous negative space',
        'an EDITORIAL magazine-style layout mixing a real photo with a few tasteful accent shapes',
        'a premium MINIMAL design with lots of white space and a single elegant focal element',
        'a vibrant 3D-render style of a relevant object or scene with soft studio lighting (no text, no logos)',
        'a warm, candid real-world photo that tells the business\'s story, documentary advertising feel',
    ];

    /** @var array<int,string> */
    private const POST_PALETTES = [
        'a fresh vibrant palette of teal, coral and warm yellow',
        'a bold palette of deep purple, magenta and electric blue',
        'a warm sunset palette of orange, pink and gold',
        'a cool professional palette of blue, mint and slate',
        'an energetic palette of green, lime and charcoal',
        'a luxurious palette of navy, gold and cream',
        'a playful palette of red, orange and sky blue',
        'a soft pastel palette with one bright accent colour',
    ];

    /**
     * Build the per-image "make this one different" art-direction brief. A
     * negative $variation picks a random style; a batch passes the post index so
     * each post rotates to a different style + palette.
     *
     * @param  array<int,string>  $colors  brand colours (used only as occasional accents)
     */
    private function artBrief(int $variation, array $colors): string
    {
        // A random base, stable within ONE request (so a batch of posts rotates to
        // DIFFERENT styles), but different on every new generation — otherwise post
        // index 0 would always map to style 0 ("lifestyle photo") and keep showing
        // the same people/character across generations.
        static $base = null;
        if ($base === null) {
            $base = random_int(0, 99999);
        }
        $idx = $variation < 0 ? random_int(0, 99999) : ($variation + $base);

        $style = self::POST_ART_STYLES[$idx % count(self::POST_ART_STYLES)];
        $palette = self::POST_PALETTES[$idx % count(self::POST_PALETTES)];

        // Use the brand colours only occasionally (as accents), so posts aren't
        // all dominated by the same brand colour.
        $paletteLine = ($colors !== [] && $idx % 3 === 0)
            ? 'Use the brand colours ' . implode(' and ', $colors) . ' as accents within ' . $palette . '. '
            : 'Use ' . $palette . '. ';

        // A fresh, random people/composition brief each call so two posts never
        // show the same person/character.
        $subjectVariations = [
            'If people appear, make them clearly DIFFERENT from a typical post — vary the number of people, gender mix, age, ethnicity, clothing, pose and setting.',
            'Prefer NO people; focus on the product, service, setting or an abstract concept instead.',
            'If a person appears, use a single different individual in a fresh setting and camera angle.',
            'Show the real product / service / place as the hero, with people only incidental or absent.',
            'Use a distinctly different scene, camera angle and composition than usual.',
        ];
        $subject = $subjectVariations[random_int(0, count($subjectVariations) - 1)];

        return "Art direction: {$style}. {$paletteLine}"
            . 'Make this design visually DISTINCT and unique — do NOT reuse the same character, mascot, people, layout or colour scheme as any other post, and avoid generic "people with a laptop and growth charts" clip-art. '
            . $subject . ' '
            . 'Unique render ' . random_int(100000, 999999) . ' (seed ' . ($idx % 100000) . '). ';
    }

    /** Public style hint for callers that build their own plain prompt. */
    public function imageStyleHint(int $variation): string
    {
        return $this->artBrief($variation, []);
    }

    private function aiDesignBytes(GbpLocation $location, string $headline, array $brand = [], int $variation = -1): ?string
    {
        $cat = $location->category ?: 'business';
        $city = $this->cityOf($location);
        $colors = array_values(array_filter([$brand['primary_color'] ?? null, $brand['secondary_color'] ?? null]));

        // The owner's own art-direction prompt (Brand Kit → "Image style prompt"),
        // if set, steers what kind of image is generated.
        $custom = trim((string) ($brand['image_prompt'] ?? ''));

        $prompt = "Create a premium, professional SQUARE 1080x1080 social-media marketing post in the polished style of a top creative agency, for a {$cat}"
            . ($city ? " in {$city}" : '') . '. '
            . "Bold, modern HEADLINE near the top, crisp and perfectly spelled: \"{$headline}\". "
            . ($custom !== '' ? "The business wants images like this — follow this direction: {$custom}. " : '')
            . $this->artBrief($variation, $colors)
            . 'Rich, high-quality finish with strong visual hierarchy, balanced and uncluttered, with plenty of clean space. '
            . 'IMPORTANT: reserve a clean, light, empty area in the TOP-RIGHT corner for a logo, and keep the very BOTTOM strip (about 10% height) completely empty for a contact bar. '
            . 'Do NOT draw any logo, brand name, company name, phone number, website, email, address or watermark anywhere — leave all of those out entirely.';

        $uri = $this->ai->generateImage($prompt);

        return $uri ? $this->imageUriToBytes($uri) : null;
    }

    /**
     * Make a logo's solid LIGHT background transparent so it blends into the
     * poster ("mix") instead of sitting inside a white box. Only background that
     * is connected to the image border is removed (tolerant flood fill), so white
     * INSIDE the logo mark is preserved. Returns a new alpha image, or the SAME
     * image when the border isn't a clean light colour (already transparent, or a
     * dark/photographic logo we must not touch).
     *
     * @param  \GdImage  $img
     * @return \GdImage
     */
    private function keyOutLogoBackground($img)
    {
        $w = imagesx($img);
        $h = imagesy($img);
        if ($w < 2 || $h < 2) {
            return $img;
        }

        $channels = function (int $x, int $y) use ($img): array {
            $rgb = imagecolorat($img, $x, $y);

            return [($rgb >> 16) & 0xFF, ($rgb >> 8) & 0xFF, $rgb & 0xFF];
        };
        // Only treat it as "a logo on a light box" when all four corners are
        // near-white — otherwise leave the logo exactly as uploaded.
        foreach ([[0, 0], [$w - 1, 0], [0, $h - 1], [$w - 1, $h - 1]] as [$cx, $cy]) {
            if (min($channels($cx, $cy)) < 232) {
                return $img;
            }
        }

        $out = imagecreatetruecolor($w, $h);
        imagealphablending($out, false);
        imagesavealpha($out, true);
        for ($y = 0; $y < $h; $y++) {
            for ($x = 0; $x < $w; $x++) {
                imagesetpixel($out, $x, $y, imagecolorat($img, $x, $y));
            }
        }
        $trans = imagecolorallocatealpha($out, 255, 255, 255, 127);

        $isLight = function (int $x, int $y) use ($img): bool {
            $rgb = imagecolorat($img, $x, $y);

            return (($rgb >> 16) & 0xFF) >= 224 && (($rgb >> 8) & 0xFF) >= 224 && ($rgb & 0xFF) >= 224;
        };

        // Flood fill inward from every border pixel through connected light pixels.
        $seen = array_fill(0, $w * $h, false);
        $stack = [];
        for ($x = 0; $x < $w; $x++) {
            $stack[] = [$x, 0];
            $stack[] = [$x, $h - 1];
        }
        for ($y = 0; $y < $h; $y++) {
            $stack[] = [0, $y];
            $stack[] = [$w - 1, $y];
        }
        while ($stack) {
            [$x, $y] = array_pop($stack);
            if ($x < 0 || $y < 0 || $x >= $w || $y >= $h) {
                continue;
            }
            $idx = $y * $w + $x;
            if ($seen[$idx]) {
                continue;
            }
            $seen[$idx] = true;
            if (! $isLight($x, $y)) {
                continue;
            }
            imagesetpixel($out, $x, $y, $trans);
            $stack[] = [$x + 1, $y];
            $stack[] = [$x - 1, $y];
            $stack[] = [$x, $y + 1];
            $stack[] = [$x, $y - 1];
        }

        return $out;
    }

    /**
     * Stamp the EXACT brand logo (top) and a contact bar with the real phone /
     * website / email (bottom) onto an AI-designed poster. Returns a PNG data URI
     * or null when GD/fonts are unavailable or the bytes can't be decoded.
     *
     * @param  array<string,mixed>  $brand
     */
    private function stampBrand(GbpLocation $location, array $brand, string $bgBytes): ?string
    {
        if (! function_exists('imagettftext') || ! function_exists('imagecreatefromstring')) {
            return null;
        }
        $bold = resource_path('fonts/DejaVuSans-Bold.ttf');
        if (! is_file($bold)) {
            return null;
        }

        try {
            $src = @imagecreatefromstring($bgBytes);
            if ($src === false) {
                return null;
            }

            $W = 1080;
            $H = 1080;
            $im = imagecreatetruecolor($W, $H);
            imagealphablending($im, true);
            // Cover-fit the AI design onto an exact 1080x1080 canvas.
            $pw = max(1, imagesx($src));
            $ph = max(1, imagesy($src));
            $scale = max($W / $pw, $H / $ph);
            $dw = (int) ($pw * $scale);
            $dh = (int) ($ph * $scale);
            imagecopyresampled($im, $src, (int) (($W - $dw) / 2), (int) (($H - $dh) / 2), 0, 0, $dw, $dh, $pw, $ph);
            imagedestroy($src);

            $white = imagecolorallocate($im, 255, 255, 255);
            $dark = imagecolorallocate($im, 23, 28, 42);
            $pri = $this->hexToRgb($brand['primary_color'] ?? null) ?? [33, 96, 239];
            $priCol = imagecolorallocate($im, $pri[0], $pri[1], $pri[2]);
            $cx = $W / 2;

            // Top-RIGHT: the EXACT logo, placed directly (no box) so it reads as
            // a natural part of the design — the AI design reserves a clean light
            // area there. A transparent-PNG logo blends best. No logo → a small
            // wordmark of the business name in the top-right.
            $logo = $this->readBrandLogo($brand);
            $name = trim($location->name ?: ($brand['name'] ?? '') ?: '');
            $src2 = $logo ? @imagecreatefromstring($logo[0]) : false;
            if ($src2 !== false) {
                imagealphablending($src2, true);
                imagesavealpha($src2, true);
                // Drop the logo's white box so it blends into the design ("mix").
                $keyed = $this->keyOutLogoBackground($src2);
                if ($keyed !== $src2) {
                    imagedestroy($src2);
                    $src2 = $keyed;
                }
                imagealphablending($src2, false);
                imagesavealpha($src2, true);
                $lw = imagesx($src2);
                $lh = imagesy($src2);
                // Bigger, clearly-visible logo: fill up to a ~460x190 box, and
                // ENLARGE a small logo (up to 4x) so it reads clearly. The
                // destination has alpha blending on, so the now-transparent logo
                // blends cleanly; the output is re-encoded as PNG below.
                $scale2 = min(460 / $lw, 190 / $lh);
                $scale2 = min($scale2, 4.0);
                $ldw = max(1, (int) ($lw * $scale2));
                $ldh = max(1, (int) ($lh * $scale2));
                imagecopyresampled($im, $src2, $W - 56 - $ldw, 40, 0, 0, $ldw, $ldh, $lw, $lh);
                imagedestroy($src2);
            } elseif ($name !== '') {
                $size = 26;
                $bbox = imagettfbbox($size, 0, $bold, $name);
                $tw = $bbox[2] - $bbox[0];
                imagettftext($im, $size, 0, $W - 50 - $tw, 44 + $size + 6, $white, $bold, $name);
            }

            // Bottom: a professional SPLIT contact bar like an agency post —
            // a brand-colour "CALL US NOW" block and a dark "VISIT OUR WEBSITE"
            // block, with the REAL phone and website (never an AI guess).
            $phone = trim((string) ($brand['phone'] ?? ''));
            $website = trim((string) ($brand['website'] ?? ''));
            $email = trim((string) ($brand['email'] ?? ''));
            if ($phone !== '' || $website !== '' || $email !== '') {
                $barH = 108;
                $barTop = $H - $barH;
                $half = (int) ($W / 2);
                $navy = imagecolorallocate($im, 15, 22, 38);
                imagefilledrectangle($im, 0, $barTop, $W, $H, $navy);
                imagefilledrectangle($im, 0, $barTop, $half, $H, $priCol);
                $labelY = $barTop + 42;
                $valueY = $barTop + 76;
                if ($phone !== '') {
                    imagettftext($im, 14, 0, 58, $labelY, $white, $bold, 'CALL US NOW');
                    imagettftext($im, 22, 0, 58, $valueY, $white, $bold, $phone);
                }
                $rightVal = $website !== '' ? $website : $email;
                if ($rightVal !== '') {
                    imagettftext($im, 14, 0, $half + 48, $labelY, $white, $bold, 'VISIT OUR WEBSITE');
                    // Shrink an over-long URL/email so it stays inside the half.
                    $vSize = 22;
                    $vbox = imagettfbbox($vSize, 0, $bold, $rightVal);
                    while (($vbox[2] - $vbox[0]) > ($half - 96) && $vSize > 13) {
                        $vSize--;
                        $vbox = imagettfbbox($vSize, 0, $bold, $rightVal);
                    }
                    imagettftext($im, $vSize, 0, $half + 48, $valueY, $white, $bold, $rightVal);
                }
            }

            ob_start();
            imagepng($im);
            $png = (string) ob_get_clean();
            imagedestroy($im);

            return $png !== '' ? 'data:image/png;base64,' . base64_encode($png) : null;
        } catch (\Throwable $e) {
            Log::warning('brand stamp failed: ' . $e->getMessage());

            return null;
        }
    }

    /**
     * A premium, TEXT-FREE and LOGO-FREE marketing background for a post, as raw
     * image bytes (or null). We never ask for text or logos because image models
     * garble them and invent fake brand marks; the exact logo and correct text
     * are composited on top afterwards. The lower half is kept calm and simple
     * because the branded info panel sits there.
     */
    private function aiSceneBytes(GbpLocation $location, string $headline, array $brand = [], int $variation = -1): ?string
    {
        $name = $location->name ?: 'a local business';
        $cat = $location->category ? ', ' . $location->category . ',' : '';
        $city = $this->cityOf($location);
        $colors = array_values(array_filter([$brand['primary_color'] ?? null, $brand['secondary_color'] ?? null]));

        $prompt = "A premium, professional marketing background image for {$name}{$cat}"
            . ($city ? " in {$city}" : '') . '. '
            . 'Theme / subject: ' . trim($headline) . '. '
            . $this->artBrief($variation, $colors)
            . 'Editorial advertising quality. Strong focal point in the UPPER HALF; keep the BOTTOM HALF calm, simple and low-detail so a text panel can sit over it. '
            . 'ABSOLUTELY NO text, NO words, NO letters, NO numbers, NO logos, NO brand marks, NO watermark anywhere in the image.';

        // No reference image → generateImage() uses a paid model (best quality)
        // when a key exists, otherwise the free text-to-image engine.
        $uri = $this->ai->generateImage($prompt);
        if (! $uri) {
            return null;
        }

        return $this->imageUriToBytes($uri);
    }

    /** Decode an AI image result (data: URI or http URL) to raw image bytes. */
    private function imageUriToBytes(string $uri): ?string
    {
        if (str_starts_with($uri, 'data:')) {
            $comma = strpos($uri, ',');
            if ($comma === false) {
                return null;
            }
            $bytes = base64_decode(substr($uri, $comma + 1), true);

            return $bytes !== false && $bytes !== '' ? $bytes : null;
        }

        if (str_starts_with($uri, 'http')) {
            try {
                $res = \Illuminate\Support\Facades\Http::timeout(60)->get($uri);

                return $res->successful() && $res->body() !== '' ? $res->body() : null;
            } catch (\Throwable $e) {
                Log::warning('scene image download failed: ' . $e->getMessage());

                return null;
            }
        }

        return null;
    }

    /**
     * Public: a locally-composed (no AI, no API cost) branded marketing graphic
     * as a PNG data URI, using this location's name/brand and the given headline.
     * Returns null only when GD/FreeType/fonts are unavailable. Used as a real
     * fallback for AI Studio when the paid image models can't run.
     *
     * @param  array<string,mixed>  $brand
     */
    public function composeMarketingDataUri(GbpLocation $location, string $headline, array $brand = []): ?string
    {
        return $this->composeBrandedImage($location, $headline, $brand);
    }

    /**
     * Public: save a base64 image data URI to the public disk and return a hosted
     * URL (or null). Used when a data URI (e.g. an AI Studio image) must become a
     * real URL — Google post images and our DB only accept URLs, not data URIs.
     */
    public function hostDataUri(string $dataUri): ?string
    {
        return $this->storeDataUri($dataUri);
    }

    /**
     * Build a branded 1080x1080 marketing graphic with GD: brand-colour gradient,
     * the real logo, business name, the headline and a contact footer — using the
     * exact values from this location's brand kit. Returns a PNG data URI, or null
     * when GD/FreeType is unavailable so the caller can fall back to AI.
     *
     * @param  array<string,mixed>  $brand
     */
    private function composeBrandedImage(GbpLocation $location, string $headline, array $brand, ?string $bgBytes = null): ?string
    {
        if (! function_exists('imagettftext') || ! function_exists('imagecreatetruecolor')) {
            return null;
        }
        $bold = resource_path('fonts/DejaVuSans-Bold.ttf');
        $reg = resource_path('fonts/DejaVuSans.ttf');
        if (! is_file($bold) || ! is_file($reg)) {
            return null;
        }

        try {
            $W = 1080;
            $H = 1080;
            // Vary the colour scheme per post so different prompts produce clearly
            // different-looking designs (not the same image twice). The brand kit's
            // own colours always win when set.
            $seed = crc32(mb_strtolower(trim($headline . '|' . ($location->name ?? ''))));
            [$palPri, $palSec] = $this->paletteFor($seed);
            $pri = $this->hexToRgb($brand['primary_color'] ?? null) ?? $palPri;
            $sec = $this->hexToRgb($brand['secondary_color'] ?? null) ?? $palSec;

            $im = imagecreatetruecolor($W, $H);
            imagealphablending($im, true);

            // A real AI photo (when supplied) fills the canvas; otherwise a
            // brand-colour gradient. Photo mode shows the photography up top with
            // a white info panel below; gradient mode is the full centred card.
            $photo = null;
            if ($bgBytes !== null && $bgBytes !== '') {
                $decoded = @imagecreatefromstring($bgBytes);
                if ($decoded !== false) {
                    $photo = $decoded;
                }
            }

            if ($photo !== null) {
                $pw = max(1, imagesx($photo));
                $ph = max(1, imagesy($photo));
                $scale = max($W / $pw, $H / $ph);
                $dw = (int) ($pw * $scale);
                $dh = (int) ($ph * $scale);
                imagecopyresampled($im, $photo, (int) (($W - $dw) / 2), (int) (($H - $dh) / 2), 0, 0, $dw, $dh, $pw, $ph);
                imagedestroy($photo);
            } else {
                // Diagonal gradient background primary -> secondary.
                for ($yy = 0; $yy < $H; $yy++) {
                    $t = $yy / $H;
                    $r = (int) ($pri[0] + ($sec[0] - $pri[0]) * $t);
                    $g = (int) ($pri[1] + ($sec[1] - $pri[1]) * $t);
                    $b = (int) ($pri[2] + ($sec[2] - $pri[2]) * $t);
                    $c = imagecolorallocate($im, $r, $g, $b);
                    imagefilledrectangle($im, 0, $yy, $W, $yy, $c);
                }
                // Soft decorative accent circles in the border frame (varied by seed).
                $this->decorate($im, $W, $H, $sec, $seed);
            }

            $white = imagecolorallocate($im, 255, 255, 255);
            $dark = imagecolorallocate($im, 23, 28, 42);
            $muted = imagecolorallocate($im, 110, 119, 138);
            $priCol = imagecolorallocate($im, $pri[0], $pri[1], $pri[2]);

            $cx = $W / 2;

            // Layout differs by mode so text never overflows the available space.
            if ($photo !== null) {
                $m = 40;
                $cardTop = 455;
                $pad = 72;
                $logoMaxLw = 320;
                $logoMaxLh = 110;
                $hlSize = 38;
                $hlLine = 50;
                $showTagline = false;
                $barH = 84;
                $this->roundedRect($im, $m, $cardTop, $W - $m, $H - $m, 36, $white);
                // Accent strip at the very top of the panel.
                $this->roundedRect($im, $m, $cardTop, $W - $m, $cardTop + 10, 6, $priCol);
                $y = $cardTop + 54;
            } else {
                $m = 56;
                $pad = 96;
                $logoMaxLw = 420;
                $logoMaxLh = 180;
                $hlSize = 46;
                $hlLine = 66;
                $showTagline = true;
                $barH = 92;
                $this->roundedRect($im, $m, $m, $W - $m, $H - $m, 40, $white);
                $y = 150;
            }
            $maxW = $W - $pad * 2;

            // Logo (or business name as a wordmark when no logo).
            $logo = $this->readBrandLogo($brand);
            $name = trim($location->name ?: ($brand['name'] ?? '') ?: 'Our Business');
            if ($logo) {
                $src = @imagecreatefromstring($logo[0]);
                if ($src !== false) {
                    imagealphablending($src, true);
                    imagesavealpha($src, true);
                    // Drop the logo's white box so it blends in ("mix").
                    $keyed = $this->keyOutLogoBackground($src);
                    if ($keyed !== $src) {
                        imagedestroy($src);
                        $src = $keyed;
                    }
                    imagealphablending($src, false);
                    imagesavealpha($src, true);
                    $lw = imagesx($src);
                    $lh = imagesy($src);
                    // Fill the logo box; enlarge a small logo (up to 3x) so it never
                    // renders tiny.
                    $scale = min($logoMaxLw / $lw, $logoMaxLh / $lh);
                    $scale = min($scale, 3.0);
                    $dw = max(1, (int) ($lw * $scale));
                    $dh = max(1, (int) ($lh * $scale));
                    imagecopyresampled($im, $src, (int) ($cx - $dw / 2), (int) $y, 0, 0, $dw, $dh, $lw, $lh);
                    imagedestroy($src);
                    $y += $dh + 40;
                } else {
                    $y = $this->centeredText($im, $bold, 34, $y + 40, $dark, $name, $cx, $maxW) + 40;
                }
            } else {
                $y = $this->centeredText($im, $bold, 36, $y + 40, $dark, $name, $cx, $maxW) + 40;
            }

            // Accent divider.
            imagefilledrectangle($im, (int) ($cx - 50), (int) $y, (int) ($cx + 50), (int) $y + 5, $priCol);
            $y += $photo !== null ? 46 : 60;

            // Headline (bold, wrapped).
            $y = $this->centeredText($im, $bold, $hlSize, $y + ($photo !== null ? 40 : 50), $dark, $headline, $cx, $maxW, $hlLine);

            // Tagline (gradient mode only — the photo panel keeps it compact).
            $tagline = trim((string) ($brand['tagline'] ?? ''));
            if ($showTagline && $tagline !== '') {
                $y = $this->centeredText($im, $reg, 24, $y + 56, $muted, $tagline, $cx, $maxW, 36);
            }

            // Contact footer bar.
            $contact = array_values(array_filter([
                trim((string) ($brand['phone'] ?? '')),
                trim((string) ($brand['website'] ?? '')),
                trim((string) ($brand['email'] ?? '')),
            ], fn ($v) => $v !== ''));
            if ($contact !== []) {
                $barTop = $H - $m - $barH - 14;
                $this->roundedRect($im, $pad, $barTop, $W - $pad, $barTop + $barH, 20, $priCol);
                $line = implode('   •   ', $contact);
                $this->centeredText($im, $bold, 21, $barTop + (int) ($barH / 2) + 8, $white, $line, $cx, $maxW - 40);
            }

            ob_start();
            imagepng($im);
            $png = (string) ob_get_clean();
            imagedestroy($im);

            if ($png === '') {
                return null;
            }

            return 'data:image/png;base64,' . base64_encode($png);
        } catch (\Throwable $e) {
            Log::warning('branded image compose failed: ' . $e->getMessage());

            return null;
        }
    }

    /**
     * A professional 2-colour gradient palette chosen deterministically from a
     * seed, so different posts look different while a post stays stable on re-gen.
     *
     * @return array{0: array{0:int,1:int,2:int}, 1: array{0:int,1:int,2:int}}
     */
    private function paletteFor(int $seed): array
    {
        $palettes = [
            [[33, 96, 239], [107, 138, 253]],   // indigo → periwinkle
            [[13, 148, 136], [34, 197, 94]],    // teal → green
            [[124, 58, 237], [217, 70, 239]],   // violet → magenta
            [[234, 88, 12], [239, 68, 68]],     // orange → red
            [[30, 64, 175], [6, 182, 212]],     // blue → cyan
            [[219, 39, 119], [251, 113, 133]],  // rose → pink
            [[5, 150, 105], [132, 204, 22]],    // emerald → lime
            [[2, 132, 199], [99, 102, 241]],    // sky → indigo
        ];

        return $palettes[abs($seed) % count($palettes)];
    }

    /** Soft decorative accent circles (varied by seed) for visual interest. */
    private function decorate($im, int $W, int $H, array $accent, int $seed): void
    {
        $tint = imagecolorallocatealpha($im, min(255, $accent[0] + 45), min(255, $accent[1] + 45), min(255, $accent[2] + 45), 96);
        $soft = imagecolorallocatealpha($im, 255, 255, 255, 112);
        $layouts = [
            [[-20, -20, 300, $soft], [$W + 30, $H + 10, 320, $tint]],
            [[$W + 20, -30, 300, $soft], [-30, $H + 20, 300, $tint]],
            [[$W / 2, -60, 260, $soft], [$W + 40, $H / 2, 300, $tint]],
            [[-30, $H / 2, 280, $tint], [$W + 20, -20, 300, $soft]],
        ];
        foreach ($layouts[abs($seed) % count($layouts)] as $s) {
            imagefilledellipse($im, (int) $s[0], (int) $s[1], (int) $s[2], (int) $s[2], $s[3]);
        }
    }

    /** Parse "#RRGGBB"/"#RGB" to [r,g,b], or null. */
    private function hexToRgb(?string $hex): ?array
    {
        if (! $hex) {
            return null;
        }
        $hex = ltrim(trim($hex), '#');
        if (strlen($hex) === 3) {
            $hex = $hex[0] . $hex[0] . $hex[1] . $hex[1] . $hex[2] . $hex[2];
        }
        if (! preg_match('/^[0-9a-fA-F]{6}$/', $hex)) {
            return null;
        }

        return [hexdec(substr($hex, 0, 2)), hexdec(substr($hex, 2, 2)), hexdec(substr($hex, 4, 2))];
    }

    /**
     * Draw word-wrapped, horizontally-centered text. $y is the baseline of the
     * first line. Returns the baseline y after the last line.
     */
    private function centeredText($im, string $font, int $size, float $y, int $color, string $text, float $cx, float $maxW, int $lineH = 0): float
    {
        $lineH = $lineH ?: (int) ($size * 1.5);
        $words = preg_split('/\s+/', trim($text)) ?: [];
        $lines = [];
        $cur = '';
        foreach ($words as $w) {
            $try = $cur === '' ? $w : $cur . ' ' . $w;
            $bbox = imagettfbbox($size, 0, $font, $try);
            if (($bbox[2] - $bbox[0]) > $maxW && $cur !== '') {
                $lines[] = $cur;
                $cur = $w;
            } else {
                $cur = $try;
            }
        }
        if ($cur !== '') {
            $lines[] = $cur;
        }
        foreach ($lines as $i => $line) {
            $bbox = imagettfbbox($size, 0, $font, $line);
            $lw = $bbox[2] - $bbox[0];
            $ly = $y + $i * $lineH;
            imagettftext($im, $size, 0, (int) ($cx - $lw / 2), (int) $ly, $color, $font, $line);
        }

        return $y + (count($lines) - 1) * $lineH;
    }

    /** Filled rounded rectangle. */
    private function roundedRect($im, int $x1, int $y1, int $x2, int $y2, int $r, int $color): void
    {
        imagefilledrectangle($im, $x1 + $r, $y1, $x2 - $r, $y2, $color);
        imagefilledrectangle($im, $x1, $y1 + $r, $x2, $y2 - $r, $color);
        imagefilledellipse($im, $x1 + $r, $y1 + $r, $r * 2, $r * 2, $color);
        imagefilledellipse($im, $x2 - $r, $y1 + $r, $r * 2, $r * 2, $color);
        imagefilledellipse($im, $x1 + $r, $y2 - $r, $r * 2, $r * 2, $color);
        imagefilledellipse($im, $x2 - $r, $y2 - $r, $r * 2, $r * 2, $color);
    }

    /**
     * Read the brand logo bytes: from the public disk (logo_path) when available,
     * else by fetching logo_url. Returns [bytes, mime] or null.
     *
     * @param  array<string,mixed>  $brand
     * @return array{0:string,1:string}|null
     */
    private function readBrandLogo(array $brand): ?array
    {
        try {
            $path = $brand['logo_path'] ?? null;
            if ($path && Storage::disk('public')->exists($path)) {
                $bytes = Storage::disk('public')->get($path);
                $mime = Storage::disk('public')->mimeType($path) ?: 'image/png';

                return [$bytes, $mime];
            }
            $url = $brand['logo_url'] ?? null;
            if ($url) {
                $res = \Illuminate\Support\Facades\Http::timeout(15)->get($url);
                if ($res->successful()) {
                    $mime = (string) ($res->header('Content-Type') ?: 'image/png');
                    if (str_starts_with($mime, 'image/')) {
                        return [(string) $res->body(), $mime];
                    }
                }
            }
        } catch (\Throwable $e) {
            Log::warning('brand logo read failed: ' . $e->getMessage());
        }

        return null;
    }

    private function storeDataUri(string $dataUri): ?string
    {
        if (! preg_match('/^data:(image\/[a-z.+-]+);base64,(.+)$/is', $dataUri, $m)) {
            $this->imageError = 'The generated image was in an unexpected format.';

            return null;
        }
        $ext = ['image/png' => 'png', 'image/jpeg' => 'jpg', 'image/jpg' => 'jpg', 'image/webp' => 'webp'][$m[1]] ?? 'png';
        $bytes = base64_decode($m[2], true);
        if ($bytes === false) {
            $this->imageError = 'The generated image could not be decoded.';

            return null;
        }

        $path = 'gbp/' . now()->format('Y/m') . '/' . Str::uuid()->toString() . '.' . $ext;
        try {
            Storage::disk('public')->put($path, $bytes);

            // Serve through the app front controller (/media/…) so the URL works
            // even when the web root isn't symlinked to storage. Google fetches
            // post images from this URL too.
            return url('media/' . $path);
        } catch (\Throwable $e) {
            Log::warning('gbp ai image store failed: ' . $e->getMessage());
            $this->imageError = 'The image was generated but could not be saved to storage (' . $e->getMessage() . ').';

            return null;
        }
    }

    /** Compact business facts for the prompt, pulled from the saved profile. */
    private function facts(GbpLocation $location): string
    {
        $meta = $location->meta ?? [];
        $f = ['Business: ' . ($location->name ?: 'this business')];

        if ($location->category) {
            $f[] = 'Category: ' . $location->category;
        }
        $city = ($meta['service_area'][0] ?? null) ?: GbpProfileService::cityFromAddress($location->address);
        if ($city) {
            $f[] = 'City: ' . $city;
        }
        if (! empty($meta['description'])) {
            $f[] = 'Current description: ' . Str::limit((string) $meta['description'], 300);
        }
        $highlights = [];
        foreach ((array) ($meta['attributes'] ?? []) as $items) {
            foreach ((array) $items as $it) {
                $highlights[] = $it;
            }
        }
        if ($highlights !== []) {
            $f[] = 'Highlights: ' . implode(', ', array_slice($highlights, 0, 8));
        }
        if ((float) $location->rating > 0) {
            $f[] = 'Rating: ' . number_format((float) $location->rating, 1) . "★ ({$location->review_count} reviews)";
        }

        return ' ' . implode('. ', $f) . '.';
    }

    /** Ask the model for strict JSON and decode it (tolerates code fences / prose). */
    private function json(string $system, string $user, int $maxTokens): ?array
    {
        $raw = $this->ai->classify($system, [['role' => 'user', 'content' => $user]]);
        if (! $raw) {
            return null;
        }
        $start = strpos($raw, '{');
        $end = strrpos($raw, '}');
        if ($start === false || $end === false || $end < $start) {
            return null;
        }
        $decoded = json_decode(substr($raw, $start, $end - $start + 1), true);

        return is_array($decoded) ? $decoded : null;
    }
}
