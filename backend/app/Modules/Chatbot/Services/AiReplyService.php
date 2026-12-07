<?php

namespace App\Modules\Chatbot\Services;

use App\Models\AiSetting;
use App\Models\Chatbot;
use App\Models\Conversation;
use App\Models\Message;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

/**
 * Generates an AI reply for a chatbot using the business's own instructions as
 * context. Supports two providers over plain HTTP (same pattern as the app's
 * other integrations): Google Gemini and Anthropic Claude. Returns null when AI
 * is unavailable/misconfigured so the caller can fall back gracefully.
 */
class AiReplyService
{
    private const ANTHROPIC_ENDPOINT = 'https://api.anthropic.com/v1/messages';
    private const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/';
    private const OPENAI_CHAT_ENDPOINT = 'https://api.openai.com/v1/chat/completions';
    private const OPENAI_IMAGE_ENDPOINT = 'https://api.openai.com/v1/images/generations';
    // Fewer history turns = smaller prompt = faster first token (lower reply latency).
    private const HISTORY_LIMIT = 6;

    /** Lazily-loaded platform AI settings (admin's provider/key/model choice). */
    private ?AiSetting $aiSettings = null;

    /** The last provider/API error, so callers can show WHY a call produced nothing. */
    private ?string $lastError = null;

    public function getLastError(): ?string
    {
        return $this->lastError;
    }

    private function settings(): AiSetting
    {
        if ($this->aiSettings === null) {
            try {
                $this->aiSettings = AiSetting::current();
            } catch (\Throwable) {
                $this->aiSettings = new AiSetting(); // table missing / early boot — env only
            }
        }

        return $this->aiSettings;
    }

    /** Effective API key for a provider (DB override, else .env). */
    private function keyFor(string $provider): ?string
    {
        return $this->settings()->keyFor($provider);
    }

    /** Effective model for a provider (DB override, else .env, else default). */
    private function modelFor(string $provider): string
    {
        return $this->settings()->modelFor($provider);
    }

    /**
     * Dispatch a text completion to the chosen provider.
     *
     * $maxTokens is the OUTPUT budget. It must be generous for content tasks
     * (post plans, SEO descriptions): modern Gemini/Claude "thinking" models
     * spend part of the budget on internal reasoning, so a low cap (e.g. 400)
     * can return EMPTY text — which looks like "AI not configured" to callers.
     */
    private function dispatchText(string $provider, string $system, array $messages, int $maxTokens = 1024): ?string
    {
        return match ($provider) {
            'anthropic' => $this->callAnthropic($system, $messages, $maxTokens),
            'openai' => $this->callOpenAI($system, $messages, $maxTokens),
            default => $this->callGemini($system, $messages, $maxTokens),
        };
    }

    /** Dispatch a vision (image/PDF) question to the chosen provider. */
    private function dispatchVision(string $provider, string $system, string $question, string $bytes, string $mime): ?string
    {
        return match ($provider) {
            'anthropic' => $this->callAnthropicVision($system, $question, $bytes, $mime),
            'openai' => $this->callOpenAIVision($system, $question, $bytes, $mime),
            default => $this->callGeminiVision($system, $question, $bytes, $mime),
        };
    }

    public function generate(Chatbot $chatbot, Conversation $conversation, string $incoming): ?string
    {
        $chain = $this->providerChain();
        if ($chain === []) {
            Log::warning('AI reply skipped: no API key configured (set GEMINI_API_KEY or ANTHROPIC_API_KEY in .env, then php artisan config:clear)');
            return null; // no AI key configured — skip AI, let caller use fallback
        }

        $system = $this->systemPrompt($chatbot);
        $messages = $this->history($conversation, $incoming);

        // Try each configured provider in order; if one fails (e.g. an invalid or
        // expired key), fall through to the next instead of giving up silently.
        foreach ($chain as $provider) {
            try {
                $reply = $this->dispatchText($provider, $system, $messages);
                if ($reply) {
                    Log::info('AI reply: answered via ' . $provider);
                    return $reply;
                }
                Log::warning("AI reply: {$provider} returned nothing, trying next provider if any");
            } catch (\Throwable $e) {
                Log::warning("AI reply via {$provider} failed: " . $e->getMessage());
            }
        }

        return null;
    }

    /**
     * One-shot completion with a custom system prompt (used for classification,
     * e.g. hot-lead detection). Returns null when no AI key is set or the call fails.
     *
     * @param array<int, array{role:string, content:string}> $messages
     */
    public function classify(string $system, array $messages, int $maxTokens = 2048): ?string
    {
        $this->lastError = null;
        $chain = $this->providerChain();
        if ($chain === []) {
            $this->lastError = 'No AI provider is active. Go to Settings → AI Provider, add a key and activate a provider.';

            return null;
        }
        foreach ($chain as $provider) {
            try {
                $reply = $this->dispatchText($provider, $system, $messages, $maxTokens);
                if ($reply) {
                    return $reply;
                }
            } catch (\Throwable $e) {
                $this->lastError = ucfirst($provider) . ' error: ' . $e->getMessage();
                Log::warning("AI classify via {$provider} failed: " . $e->getMessage());
            }
        }

        return null;
    }

    /**
     * Look at an image or PDF the customer sent and answer about it, using the
     * business instructions as context. Returns null when AI is unavailable, the
     * media type is unsupported, or the call fails.
     */
    public function describeMedia(Chatbot $chatbot, ?string $caption, string $bytes, string $mime): ?string
    {
        $chain = $this->providerChain();
        if ($chain === []) {
            return null;
        }

        // Only images and PDFs can be understood visually.
        if (! str_starts_with($mime, 'image/') && $mime !== 'application/pdf') {
            return null;
        }

        $system = $this->systemPrompt($chatbot) . "\n\n"
            . "The customer has sent a file (an image or a PDF). Look at it carefully and respond helpfully, "
            . "in line with the business information above. If it is a bill, invoice, receipt, screenshot or photo, "
            . "you may read the visible details and answer about them. If you cannot read it clearly, say so politely "
            . "and ask the customer to resend or clarify. Never invent details that are not visible in the file.";

        $question = trim((string) $caption) !== ''
            ? trim((string) $caption)
            : 'Please look at the attached file and tell me what it is about, and help me with it.';

        foreach ($chain as $provider) {
            try {
                $reply = $this->dispatchVision($provider, $system, $question, $bytes, $mime);
                if ($reply) {
                    return $reply;
                }
            } catch (\Throwable $e) {
                Log::warning("AI media via {$provider} failed: " . $e->getMessage());
            }
        }

        return null;
    }

    /**
     * Look at an image/PDF and return a short description for a given
     * instruction. Chatbot-independent (used by the GBP AI post generator so the
     * AI can "see" an uploaded file). Returns null when no AI is configured.
     */
    public function visionDescribe(string $instruction, string $bytes, string $mime): ?string
    {
        $chain = $this->providerChain();
        if ($chain === [] || (! str_starts_with($mime, 'image/') && $mime !== 'application/pdf')) {
            return null;
        }

        foreach ($chain as $provider) {
            try {
                $reply = $this->dispatchVision($provider, 'You are a concise visual assistant.', $instruction, $bytes, $mime);
                if ($reply) {
                    return trim($reply);
                }
            } catch (\Throwable $e) {
                Log::warning("AI vision via {$provider} failed: " . $e->getMessage());
            }
        }

        return null;
    }

    /**
     * Ordered list of providers to try. The preferred one (AI_PROVIDER) comes
     * first; the other follows as a fallback. Only providers whose key is set are
     * included — so a single configured key still works, and when both are set a
     * failure on one rolls over to the other.
     *
     * @return array<int, string>
     */
    private function providerChain(): array
    {
        // When the admin has chosen an active provider, use ONLY that one — no
        // fallback to the others — so exactly one provider runs at a time.
        if ($active = $this->settings()->activeProvider()) {
            return [$active];
        }

        // No provider forced → auto-detect: every provider that has a key,
        // preferred first.
        $available = [];
        foreach (AiSetting::PROVIDERS as $p) {
            if ($this->keyFor($p)) {
                $available[$p] = true;
            }
        }
        if ($available === []) {
            return [];
        }

        $pref = config('services.ai.provider');
        $order = in_array($pref, AiSetting::PROVIDERS, true)
            ? array_merge([$pref], array_values(array_diff(AiSetting::PROVIDERS, [$pref])))
            : AiSetting::PROVIDERS;

        return array_values(array_filter($order, fn ($p) => isset($available[$p])));
    }

    /** Which providers currently have a key (for diagnostics). */
    public function configuredProviders(): array
    {
        return $this->providerChain();
    }

    /**
     * Live-test one provider's key + model with a tiny prompt (for Settings).
     *
     * @return array{ok:bool, message?:string, sample?:string, model?:string}
     */
    public function testProvider(string $provider): array
    {
        if (! in_array($provider, AiSetting::PROVIDERS, true)) {
            return ['ok' => false, 'message' => 'Unknown provider.'];
        }
        if (! $this->keyFor($provider)) {
            return ['ok' => false, 'message' => "No API key set for {$provider}."];
        }

        $this->lastError = null;
        try {
            $text = $this->dispatchText(
                $provider,
                'You are a connectivity test. Reply with a short friendly greeting only.',
                [['role' => 'user', 'content' => 'Say hello in five words.']],
            );
        } catch (\Throwable $e) {
            return ['ok' => false, 'message' => $e->getMessage()];
        }

        // Surface the provider's actual error (bad key, no credits, wrong model…)
        // instead of a generic "no response", so the admin knows what to fix.
        return $text
            ? ['ok' => true, 'sample' => $text, 'model' => $this->modelFor($provider)]
            : ['ok' => false, 'message' => $this->getLastError() ?: 'No response — check the API key and model name.'];
    }

    /**
     * Live-test a provider's IMAGE engine directly (OpenAI or Gemini), bypassing
     * the free fallback, so the admin sees exactly whether their paid image model
     * works and, if not, the provider's real error (wrong model id, org not
     * verified, no image access, no credits…).
     */
    public function testImageProvider(string $provider): array
    {
        if (! in_array($provider, ['gemini', 'openai'], true)) {
            return ['ok' => false, 'message' => ucfirst($provider) . ' cannot generate images — only Gemini and OpenAI can.'];
        }
        if (! $this->keyFor($provider)) {
            return ['ok' => false, 'message' => "No API key set for {$provider}. Add it above and save first."];
        }

        $this->lastError = null;
        $prompt = 'A simple test image: one solid blue circle centered on a plain white background. No text.';
        try {
            $img = $provider === 'openai' ? $this->callOpenAIImage($prompt) : $this->callGeminiImage($prompt);
        } catch (\Throwable $e) {
            return ['ok' => false, 'message' => $e->getMessage()];
        }

        $model = $provider === 'openai' ? $this->settings()->openaiImageModel() : $this->settings()->geminiImageModel();

        return ($img && (str_starts_with($img, 'data:') || str_starts_with($img, 'http')))
            ? ['ok' => true, 'model' => $model]
            : ['ok' => false, 'message' => $this->getLastError() ?: 'No image returned — check the image model id and that your OpenAI account has image generation access.'];
    }

    /**
     * Is image generation available? Always true: besides Gemini/OpenAI (paid,
     * keyed) we have a free, no-key fallback engine, so AI Studio can always
     * produce a real image.
     */
    public function canGenerateImages(): bool
    {
        return true;
    }

    /** Free, no-key image engine enabled? (Default on; set to false to disable.) */
    private function freeImagesEnabled(): bool
    {
        return (bool) config('services.free_images.enabled', true);
    }

    /**
     * Is a paid, TEXT-capable image provider configured (Gemini or OpenAI)?
     * Only these can render legible text/logos inside a generated graphic; the
     * free engine cannot, so callers use it to decide whether to ask the model
     * for a full text design or to overlay brand text themselves.
     */
    public function hasImageKey(): bool
    {
        return (bool) ($this->keyFor('gemini') || $this->keyFor('openai'));
    }

    /**
     * Generate an image from a text prompt. Uses the active provider's image
     * engine when it supports images (Gemini or OpenAI), else any available key.
     * A reference image (image-to-image) prefers Gemini. Returns a `data:` URI
     * (base64) or null so callers can fall back to a placeholder.
     */
    public function generateImage(string $prompt, ?string $refBytes = null, ?string $refMime = null): ?string
    {
        $this->lastError = null;
        $active = $this->settings()->activeProvider();

        // Try the ACTIVE provider first (the one the admin chose), then fall back
        // to the other image-capable provider — so an image is produced whenever
        // ANY provider's image model works. A reference image (image-to-image)
        // only works on Gemini, so prefer Gemini when one is supplied.
        $order = match ($active) {
            'openai' => ['openai', 'gemini'],
            'gemini' => ['gemini', 'openai'],
            default => ['gemini', 'openai'],
        };
        if ($refBytes !== null && $this->keyFor('gemini')) {
            $order = array_values(array_unique(array_merge(['gemini'], $order)));
        }

        // Collect every provider's failure reason so the UI can show WHY nothing
        // was produced — e.g. "OpenAI …: your org must be verified" alongside
        // "Gemini …: credits depleted" — instead of only the last provider's error.
        $errors = [];
        foreach ($order as $provider) {
            if ($provider === 'gemini' && $this->keyFor('gemini')) {
                $img = $this->callGeminiImage($prompt, $refBytes, $refMime);
                if ($img) {
                    return $img;
                }
                if ($this->lastError) {
                    $errors[] = $this->lastError;
                }
            } elseif ($provider === 'openai' && $this->keyFor('openai')) {
                $img = $this->callOpenAIImage($prompt);
                if ($img) {
                    return $img;
                }
                if ($this->lastError) {
                    $errors[] = $this->lastError;
                }
            }
        }

        // Free, no-key fallback that still produces a REAL AI image — so AI Studio
        // works even when the paid providers are down (no key, depleted credits,
        // unverified account). Image-to-image (a reference photo) still needs
        // Gemini, so only use this for pure text prompts.
        if ($refBytes === null && $this->freeImagesEnabled()) {
            $img = $this->callFreeImage($prompt);
            if ($img) {
                return $img;
            }
            if ($this->lastError) {
                $errors[] = $this->lastError;
            }
        }

        // Nothing worked — surface every provider's reason, not just the last one.
        if ($errors) {
            $this->lastError = implode(' · ', array_values(array_unique($errors)));
        }

        return null;
    }

    /**
     * Free, keyless text-to-image via Pollinations. Returns a `data:` URI or null.
     * A random seed is used so repeated prompts don't return the same picture.
     */
    private function callFreeImage(string $prompt): ?string
    {
        $prompt = trim($prompt);
        if ($prompt === '') {
            return null;
        }
        try {
            $url = 'https://image.pollinations.ai/prompt/' . rawurlencode(mb_substr($prompt, 0, 1500))
                . '?width=1024&height=1024&nologo=true&model=flux&seed=' . random_int(1, 999999);
            $res = Http::timeout(90)->withHeaders(['Accept' => 'image/*'])->get($url);
        } catch (\Throwable $e) {
            $this->lastError = 'Free image service error: ' . $e->getMessage();
            Log::warning('free image generation failed: ' . $e->getMessage());

            return null;
        }

        if ($res->failed()) {
            $this->lastError = 'Free image service: HTTP ' . $res->status();

            return null;
        }

        $bytes = $res->body();
        $mime = trim(explode(';', (string) ($res->header('Content-Type') ?: 'image/jpeg'))[0]);
        if ($bytes === '' || ! str_starts_with($mime, 'image/')) {
            $this->lastError = 'Free image service returned no image.';

            return null;
        }

        return 'data:' . $mime . ';base64,' . base64_encode($bytes);
    }

    /** Gemini image model (image-to-image when a reference is given). */
    private function callGeminiImage(string $prompt, ?string $refBytes = null, ?string $refMime = null): ?string
    {
        $apiKey = $this->keyFor('gemini');
        if (! $apiKey) {
            return null;
        }

        $model = $this->settings()->geminiImageModel();
        $url = self::GEMINI_ENDPOINT . $model . ':generateContent?key=' . urlencode($apiKey);

        // When a reference image is given, include it so the model edits/builds
        // on it (image-to-image) rather than generating purely from text.
        $parts = [['text' => $prompt]];
        if ($refBytes !== null && $refMime !== null && str_starts_with($refMime, 'image/')) {
            $parts[] = ['inline_data' => ['mime_type' => $refMime, 'data' => base64_encode($refBytes)]];
        }

        try {
            $res = Http::timeout(90)->post($url, [
                'contents' => [[
                    'role' => 'user',
                    'parts' => $parts,
                ]],
                // Image-generation models (e.g. gemini-2.5-flash-image) return an
                // image ONLY when IMAGE is in responseModalities; without this they
                // reply with text and we get no picture.
                'generationConfig' => ['responseModalities' => ['TEXT', 'IMAGE']],
            ]);
        } catch (\Throwable $e) {
            Log::warning('AI image generation failed: ' . $e->getMessage());
            $this->lastError = 'Image generation request failed: ' . $e->getMessage();
            return null;
        }

        if ($res->failed()) {
            $msg = $res->json('error.message') ?? ('HTTP ' . $res->status());
            Log::warning('Gemini image API error', ['status' => $res->status(), 'body' => $msg, 'model' => $model]);
            $this->lastError = "Gemini image model \"{$model}\": {$msg}. Set a valid image model (e.g. gemini-2.5-flash-image) in Settings → AI Provider.";

            return null;
        }

        // The image comes back as an inline_data part (base64). Grab the first one.
        foreach ($res->json('candidates.0.content.parts', []) as $part) {
            $data = $part['inline_data']['data'] ?? $part['inlineData']['data'] ?? null;
            if ($data) {
                $mime = $part['inline_data']['mime_type'] ?? $part['inlineData']['mimeType'] ?? 'image/png';
                $this->recordImageUsage('gemini', $model);

                return "data:{$mime};base64,{$data}";
            }
        }

        Log::warning('Gemini image API returned no image data', ['model' => $model]);
        $this->lastError = "Gemini model \"{$model}\" did not return an image. Use an image-capable model (e.g. gemini-2.5-flash-image) in Settings → AI Provider.";

        return null;
    }

    /** @param array<int, array{role:string, content:string}> $messages */
    /**
     * Record token usage + cost for a successful provider response. Best-effort —
     * never throws, never slows the AI call (accounting only).
     */
    private function recordUsage(string $provider, string $operation, \Illuminate\Http\Client\Response $res, ?string $model = null): void
    {
        try {
            $model = $model ?: $this->modelFor($provider);
            [$in, $out] = match ($provider) {
                'gemini' => [(int) $res->json('usageMetadata.promptTokenCount', 0), (int) $res->json('usageMetadata.candidatesTokenCount', 0)],
                'openai' => [(int) $res->json('usage.prompt_tokens', 0), (int) $res->json('usage.completion_tokens', 0)],
                'anthropic' => [(int) $res->json('usage.input_tokens', 0), (int) $res->json('usage.output_tokens', 0)],
                default => [0, 0],
            };
            app(\App\Support\AiUsageRecorder::class)->recordText($provider, $model, $in, $out, $operation);
        } catch (\Throwable $e) {
            // accounting must never affect the AI feature
        }
    }

    private function recordImageUsage(string $provider, string $model): void
    {
        try {
            app(\App\Support\AiUsageRecorder::class)->recordImage($provider, $model, 1);
        } catch (\Throwable $e) {
            // ignore
        }
    }

    private function callGemini(string $system, array $messages, int $maxTokens = 1024): ?string
    {
        $model = $this->modelFor('gemini');
        $contents = array_map(fn ($m) => [
            'role' => $m['role'] === 'assistant' ? 'model' : 'user',
            'parts' => [['text' => $m['content']]],
        ], $messages);

        $apiKey = $this->keyFor('gemini');
        $url = self::GEMINI_ENDPOINT . $model . ':generateContent?key=' . urlencode($apiKey);

        $res = Http::timeout(60)
            ->post($url, [
                'system_instruction' => ['parts' => [['text' => $system]]],
                'contents' => $contents,
                'generationConfig' => ['maxOutputTokens' => max(256, $maxTokens), 'temperature' => 0.7],
            ]);

        if ($res->failed()) {
            $msg = $res->json('error.message') ?? ('HTTP ' . $res->status());
            Log::warning('Gemini reply API error', ['status' => $res->status(), 'body' => $msg]);
            $this->lastError = 'Gemini: ' . $msg;

            return null;
        }

        $text = $res->json('candidates.0.content.parts.0.text');
        if (! $text) {
            // Thinking models can hit the output cap before emitting text.
            $finish = $res->json('candidates.0.finishReason');
            if ($finish === 'MAX_TOKENS') {
                $this->lastError = 'Gemini hit the output limit before finishing. Try again — the token budget has been raised.';
            }
        }

        $this->recordUsage('gemini', 'text', $res, $model);

        return $text ? trim($text) : null;
    }

    private function callGeminiVision(string $system, string $question, string $bytes, string $mime): ?string
    {
        $model = $this->modelFor('gemini');
        $apiKey = $this->keyFor('gemini');
        $url = self::GEMINI_ENDPOINT . $model . ':generateContent?key=' . urlencode($apiKey);

        $res = Http::timeout(45)->post($url, [
            'system_instruction' => ['parts' => [['text' => $system]]],
            'contents' => [[
                'role' => 'user',
                'parts' => [
                    ['text' => $question],
                    ['inline_data' => ['mime_type' => $mime, 'data' => base64_encode($bytes)]],
                ],
            ]],
            'generationConfig' => ['maxOutputTokens' => 700, 'temperature' => 0.5],
        ]);

        if ($res->failed()) {
            Log::warning('Gemini vision API error', ['status' => $res->status(), 'body' => $res->json('error.message')]);
            return null;
        }

        $this->recordUsage('gemini', 'vision', $res, $model);
        $text = $res->json('candidates.0.content.parts.0.text');

        return $text ? trim($text) : null;
    }

    private function callAnthropicVision(string $system, string $question, string $bytes, string $mime): ?string
    {
        $media = $mime === 'application/pdf'
            ? ['type' => 'document', 'source' => ['type' => 'base64', 'media_type' => 'application/pdf', 'data' => base64_encode($bytes)]]
            : ['type' => 'image', 'source' => ['type' => 'base64', 'media_type' => $mime, 'data' => base64_encode($bytes)]];

        $res = Http::withHeaders([
            'x-api-key' => $this->keyFor('anthropic'),
            'anthropic-version' => '2023-06-01',
            'content-type' => 'application/json',
        ])->timeout(45)->post(self::ANTHROPIC_ENDPOINT, [
            'model' => $this->modelFor('anthropic'),
            'max_tokens' => 700,
            'system' => $system,
            'messages' => [[
                'role' => 'user',
                'content' => [['type' => 'text', 'text' => $question], $media],
            ]],
        ]);

        if ($res->failed()) {
            Log::warning('Anthropic vision API error', ['status' => $res->status(), 'body' => $res->json('error.message')]);
            return null;
        }

        $this->recordUsage('anthropic', 'vision', $res);
        foreach ($res->json('content', []) as $block) {
            if (($block['type'] ?? '') === 'text' && ! empty(trim($block['text'] ?? ''))) {
                return trim($block['text']);
            }
        }

        return null;
    }

    /** @param array<int, array{role:string, content:string}> $messages */
    private function callAnthropic(string $system, array $messages, int $maxTokens = 1024): ?string
    {
        $res = Http::withHeaders([
            'x-api-key' => $this->keyFor('anthropic'),
            'anthropic-version' => '2023-06-01',
            'content-type' => 'application/json',
        ])->timeout(60)->post(self::ANTHROPIC_ENDPOINT, [
            'model' => $this->modelFor('anthropic'),
            'max_tokens' => max(512, $maxTokens),
            'system' => $system,
            'output_config' => ['effort' => 'low'], // quick, chat-style replies
            'messages' => $messages,
        ]);

        if ($res->failed()) {
            $msg = $res->json('error.message') ?? ('HTTP ' . $res->status());
            Log::warning('AI reply API error', ['status' => $res->status(), 'body' => $msg]);
            $this->lastError = 'Anthropic: ' . $msg;

            return null;
        }

        $this->recordUsage('anthropic', 'text', $res);
        // Return the first text block (thinking blocks, if any, are skipped).
        foreach ($res->json('content', []) as $block) {
            if (($block['type'] ?? '') === 'text' && ! empty(trim($block['text'] ?? ''))) {
                return trim($block['text']);
            }
        }

        return null;
    }

    /** @param array<int, array{role:string, content:string}> $messages */
    private function callOpenAI(string $system, array $messages, int $maxTokens = 1024): ?string
    {
        $key = $this->keyFor('openai');
        if (! $key) {
            return null;
        }

        $msgs = array_merge(
            [['role' => 'system', 'content' => $system]],
            array_map(fn ($m) => [
                'role' => $m['role'] === 'assistant' ? 'assistant' : 'user',
                'content' => $m['content'],
            ], $messages),
        );

        $res = Http::withToken($key)->timeout(60)->post(self::OPENAI_CHAT_ENDPOINT, [
            'model' => $this->modelFor('openai'),
            'messages' => $msgs,
            'max_tokens' => max(512, $maxTokens),
            'temperature' => 0.7,
        ]);

        if ($res->failed()) {
            $msg = $res->json('error.message') ?? ('HTTP ' . $res->status());
            Log::warning('OpenAI reply API error', ['status' => $res->status(), 'body' => $msg]);
            $this->lastError = 'OpenAI: ' . $msg;

            return null;
        }

        $this->recordUsage('openai', 'text', $res);
        $text = $res->json('choices.0.message.content');

        return $text ? trim($text) : null;
    }

    private function callOpenAIVision(string $system, string $question, string $bytes, string $mime): ?string
    {
        $key = $this->keyFor('openai');
        // OpenAI chat vision takes images via a data URL; PDFs are not supported here.
        if (! $key || $mime === 'application/pdf') {
            return null;
        }

        $res = Http::withToken($key)->timeout(45)->post(self::OPENAI_CHAT_ENDPOINT, [
            'model' => $this->modelFor('openai'),
            'max_tokens' => 700,
            'messages' => [
                ['role' => 'system', 'content' => $system],
                ['role' => 'user', 'content' => [
                    ['type' => 'text', 'text' => $question],
                    ['type' => 'image_url', 'image_url' => ['url' => "data:{$mime};base64," . base64_encode($bytes)]],
                ]],
            ],
        ]);

        if ($res->failed()) {
            Log::warning('OpenAI vision API error', ['status' => $res->status(), 'body' => $res->json('error.message')]);
            return null;
        }

        $this->recordUsage('openai', 'vision', $res);
        $text = $res->json('choices.0.message.content');

        return $text ? trim($text) : null;
    }

    /** OpenAI image generation (gpt-image-1 by default). Returns a `data:` URI. */
    private function callOpenAIImage(string $prompt): ?string
    {
        $key = $this->keyFor('openai');
        if (! $key) {
            $this->lastError = 'No OpenAI API key set. Add it in Settings → AI Provider.';

            return null;
        }

        // Try the admin-chosen image model first (Settings → AI Provider); if it is
        // gpt-image-1 (which needs OpenAI organization verification) and fails,
        // retry with dall-e-3 / dall-e-2 which work on any funded account.
        $configured = $this->settings()->openaiImageModel();
        $models = array_values(array_unique([$configured, 'gpt-image-1', 'dall-e-3', 'dall-e-2']));

        foreach ($models as $model) {
            try {
                $res = Http::withToken($key)->timeout(90)->post(self::OPENAI_IMAGE_ENDPOINT, [
                    'model' => $model,
                    'prompt' => $prompt,
                    'size' => '1024x1024',
                    'n' => 1,
                ]);
            } catch (\Throwable $e) {
                $this->lastError = 'OpenAI image request failed: ' . $e->getMessage();
                Log::warning('OpenAI image generation failed: ' . $e->getMessage());
                continue;
            }

            if ($res->failed()) {
                $msg = $res->json('error.message') ?: ('HTTP ' . $res->status());
                $this->lastError = "OpenAI image model \"{$model}\": {$msg}";
                Log::warning('OpenAI image API error', ['status' => $res->status(), 'model' => $model, 'body' => $msg]);
                continue; // try the next model (dall-e-3)
            }

            $b64 = $res->json('data.0.b64_json');
            if ($b64) {
                $this->recordImageUsage('openai', $model);

                return 'data:image/png;base64,' . $b64;
            }

            // Some models (dall-e-3) return a hosted URL instead of base64.
            $url = $res->json('data.0.url') ?: null;
            if ($url) {
                $this->recordImageUsage('openai', $model);

                return $url;
            }

            $this->lastError = "OpenAI model \"{$model}\" returned no image.";
        }

        return null;
    }

    private function systemPrompt(Chatbot $chatbot): string
    {
        $business = trim((string) $chatbot->ai_instructions) ?: 'A business that uses WhatsApp to talk to its customers.';

        return implode("\n", [
            'You are the WhatsApp assistant for a business. Reply to the customer helpfully and concisely, like a friendly human agent on WhatsApp.',
            '',
            'BUSINESS INFORMATION & INSTRUCTIONS (your only source of truth):',
            $business,
            '',
            'RULES:',
            '- Answer only from the business information above. If the answer is not there or is out of scope, politely say you will connect them with a team member — do not make things up.',
            '- Never invent prices, offers, timings, or policies that are not stated above.',
            '- Reply in the same language the customer writes in (match Hindi / Hinglish / English).',
            '- Follow the tone, length, format and example replies given in the business instructions above.',
            '- Write WhatsApp-friendly plain text — emojis are fine; avoid markdown headings, tables or code blocks.',
        ]);
    }

    /**
     * Build a normalized messages array: recent turns (inbound=user,
     * outbound=assistant), consecutive same-role turns merged, starting with a
     * user turn, and always ending with the current incoming message.
     *
     * @return array<int, array{role:string, content:string}>
     */
    private function history(Conversation $conversation, string $incoming): array
    {
        $rows = Message::withoutGlobalScopes()
            ->where('conversation_id', $conversation->id)
            ->whereIn('type', ['text'])
            ->whereNotNull('body')
            ->orderByDesc('id')
            ->limit(self::HISTORY_LIMIT)
            ->get()
            ->reverse()
            ->values();

        $turns = [];
        foreach ($rows as $m) {
            $role = $m->direction === Message::DIRECTION_OUTBOUND ? 'assistant' : 'user';
            $text = trim((string) $m->body);
            if ($text === '') {
                continue;
            }
            if (! empty($turns) && $turns[count($turns) - 1]['role'] === $role) {
                $turns[count($turns) - 1]['content'] .= "\n" . $text;
            } else {
                $turns[] = ['role' => $role, 'content' => $text];
            }
        }

        // Ensure the very last turn is the current incoming customer message.
        if (empty($turns) || $turns[count($turns) - 1]['role'] !== 'user'
            || $turns[count($turns) - 1]['content'] !== trim($incoming)) {
            if (! empty($turns) && $turns[count($turns) - 1]['role'] === 'user') {
                $turns[count($turns) - 1]['content'] = trim($incoming);
            } else {
                $turns[] = ['role' => 'user', 'content' => trim($incoming)];
            }
        }

        // Drop any leading assistant turns — the array must start with a user turn.
        while (! empty($turns) && $turns[0]['role'] !== 'user') {
            array_shift($turns);
        }

        return $turns;
    }
}
