<?php

namespace App\Modules\Admin\Controllers;

use App\Http\Controllers\Controller;
use App\Models\AiSetting;
use App\Modules\Chatbot\Services\AiReplyService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * Super Admin → Settings → AI Provider. Lets the admin pick ONE active provider
 * (Gemini / Anthropic / OpenAI), set its API key + model, activate it, and test
 * it live. Keys are write-only from the UI (never sent back in full) and stored
 * encrypted. When no active provider is set, the app uses the .env keys.
 */
class AiSettingsController extends Controller
{
    public function show(Request $request): JsonResponse
    {
        return $this->ok(['ai' => $this->toArray(AiSetting::current())]);
    }

    public function update(Request $request): JsonResponse
    {
        $data = $request->validate([
            'is_active' => ['sometimes', 'boolean'],
            'active_provider' => ['sometimes', 'nullable', Rule::in(AiSetting::PROVIDERS)],
            'gemini_model' => ['sometimes', 'nullable', 'string', 'max:100'],
            'gemini_image_model' => ['sometimes', 'nullable', 'string', 'max:100'],
            'anthropic_model' => ['sometimes', 'nullable', 'string', 'max:100'],
            'openai_model' => ['sometimes', 'nullable', 'string', 'max:100'],
            // Free text — any OpenAI image model id the account supports (new
            // models like gpt-image-2.* appear faster than a fixed list).
            'openai_image_model' => ['sometimes', 'nullable', 'string', 'max:100'],
            // Keys are optional — only overwrite when a non-empty, non-masked value is sent.
            'gemini_api_key' => ['sometimes', 'nullable', 'string', 'max:500'],
            'anthropic_api_key' => ['sometimes', 'nullable', 'string', 'max:500'],
            'openai_api_key' => ['sometimes', 'nullable', 'string', 'max:500'],
            // Current balance (USD) the admin has loaded on each provider. Providers
            // expose no reliable public balance API, so this is admin-maintained and
            // the dashboard shows "balance − tracked spend = remaining".
            'gemini_balance' => ['sometimes', 'nullable', 'numeric', 'min:0'],
            'anthropic_balance' => ['sometimes', 'nullable', 'numeric', 'min:0'],
            'openai_balance' => ['sometimes', 'nullable', 'numeric', 'min:0'],
        ]);

        $settings = AiSetting::current();

        // Per-provider loaded balance → meta['balances'].
        $balances = ($settings->meta['balances'] ?? []);
        foreach (['gemini', 'anthropic', 'openai'] as $p) {
            if (array_key_exists($p . '_balance', $data)) {
                $balances[$p] = $data[$p . '_balance'] === null ? null : (float) $data[$p . '_balance'];
            }
        }
        $meta0 = $settings->meta ?? [];
        $meta0['balances'] = $balances;
        $settings->meta = $meta0;

        foreach (['is_active', 'active_provider', 'gemini_model', 'anthropic_model', 'openai_model'] as $field) {
            if (array_key_exists($field, $data)) {
                $settings->{$field} = $data[$field];
            }
        }
        // The image models live in meta (text and image models differ).
        if (array_key_exists('gemini_image_model', $data)) {
            $meta = $settings->meta ?? [];
            $meta['gemini_image_model'] = $data['gemini_image_model'] ?: null;
            $settings->meta = $meta;
        }
        if (array_key_exists('openai_image_model', $data)) {
            $meta = $settings->meta ?? [];
            $meta['openai_image_model'] = $data['openai_image_model'] ?: null;
            $settings->meta = $meta;
        }
        foreach (['gemini_api_key', 'anthropic_api_key', 'openai_api_key'] as $field) {
            if (array_key_exists($field, $data) && $this->isNewKey($data[$field])) {
                $settings->{$field} = $data[$field];
            }
        }

        // Turning it on requires the chosen provider to actually have a key.
        if ($settings->is_active && ! $settings->activeProvider()) {
            return $this->fail('Select a provider that has an API key before activating.', ['active_provider' => ['no key']], 422);
        }

        $settings->save();

        return $this->ok(['ai' => $this->toArray($settings->fresh()), 'message' => 'AI provider settings saved.']);
    }

    /** Live-test a provider's key + model. */
    public function test(Request $request, AiReplyService $ai): JsonResponse
    {
        $data = $request->validate([
            'provider' => ['required', Rule::in(AiSetting::PROVIDERS)],
        ]);

        return $this->ok(['result' => $ai->testProvider($data['provider'])]);
    }

    /** Live-test a provider's IMAGE engine (OpenAI / Gemini), bypassing free fallback. */
    public function testImage(Request $request, AiReplyService $ai): JsonResponse
    {
        $data = $request->validate([
            'provider' => ['required', Rule::in(AiSetting::PROVIDERS)],
        ]);

        return $this->ok(['result' => $ai->testImageProvider($data['provider'])]);
    }

    /** Whether a submitted key is a real new value (not empty, not the masked dots). */
    private function isNewKey(?string $value): bool
    {
        $v = trim((string) $value);

        return $v !== '' && ! preg_match('/^[•*]+$/u', $v);
    }

    /** UI shape — keys are never returned, only whether one is set + its last 4. */
    private function toArray(AiSetting $s): array
    {
        $providers = [];
        foreach (AiSetting::PROVIDERS as $p) {
            $dbKey = $s->{$p . '_api_key'} ?: null;
            $effective = $s->keyFor($p);
            $providers[$p] = [
                'has_key' => (bool) $effective,
                'key_source' => $dbKey ? 'saved' : ($effective ? 'env' : 'none'),
                'key_last4' => $effective ? substr($effective, -4) : null,
                'model' => $s->modelFor($p),
                'model_default' => AiSetting::DEFAULT_MODELS[$p] ?? '',
                'balance' => $s->meta['balances'][$p] ?? null,
            ];
        }

        return [
            'is_active' => (bool) $s->is_active,
            'active_provider' => $s->active_provider,
            'effective_provider' => $s->activeProvider(),
            'providers' => $providers,
            'gemini_image_model' => $s->geminiImageModel(),
            'openai_image_model' => $s->openaiImageModel(),
            'openai_image_models' => AiSetting::OPENAI_IMAGE_MODELS,
            'can_generate_images' => (bool) ($s->keyFor('gemini') || $s->keyFor('openai')),
        ];
    }
}
