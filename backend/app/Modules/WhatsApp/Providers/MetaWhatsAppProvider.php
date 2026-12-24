<?php

namespace App\Modules\WhatsApp\Providers;

use App\Modules\WhatsApp\Contracts\WhatsAppProviderInterface;
use App\Modules\WhatsApp\Exceptions\WhatsAppApiException;
use App\Modules\WhatsApp\Support\Masker;
use App\Modules\WhatsApp\Support\MetaErrorMapper;
use Closure;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;

/**
 * Production provider. Talks to the Meta Graph API (version pinned via
 * config('services.meta.api_version'), default v23.0). The System User token is
 * injected per WABA — never a 24h user token, never exposed to the client.
 *
 * Every call is timed, retried on transient failures, logged with secrets/PII
 * masked (via the injected $logger), and on error raises a WhatsAppApiException
 * carrying a user-safe message while keeping the raw Meta detail for logs.
 */
class MetaWhatsAppProvider implements WhatsAppProviderInterface
{
    /**
     * @param  Closure|null  $logger  fn(array $maskedLog): void — persists to api_logs
     */
    public function __construct(
        private readonly string $baseUrl,
        private readonly string $token,
        private readonly ?Closure $logger = null,
        private readonly int $timeout = 30,
        private readonly int $retries = 2,
        private readonly int $retryDelayMs = 300,
    ) {}

    private function graph(): PendingRequest
    {
        return Http::withToken($this->token)
            ->baseUrl($this->baseUrl)
            ->acceptJson()
            ->timeout($this->timeout)
            // Retry only transient errors; do NOT retry 4xx client errors.
            ->retry($this->retries, $this->retryDelayMs, function ($exception, $request) {
                return $exception instanceof ConnectionException
                    || ($exception->response ?? null)?->serverError();
            }, throw: false);
    }

    public function sendMessage(string $phoneNumberId, string $to, array $message): array
    {
        $body = array_merge(['messaging_product' => 'whatsapp', 'recipient_type' => 'individual', 'to' => $to], $message);

        return $this->perform('POST', "/{$phoneNumberId}/messages", $body,
            fn (PendingRequest $g) => $g->post("/{$phoneNumberId}/messages", $body));
    }

    public function sendTemplate(string $phoneNumberId, string $to, array $template): array
    {
        $body = ['messaging_product' => 'whatsapp', 'to' => $to, 'type' => 'template', 'template' => $template];

        return $this->perform('POST', "/{$phoneNumberId}/messages", $body,
            fn (PendingRequest $g) => $g->post("/{$phoneNumberId}/messages", $body));
    }

    public function getTemplates(string $wabaId): array
    {
        return $this->perform('GET', "/{$wabaId}/message_templates", ['limit' => 250],
            fn (PendingRequest $g) => $g->get("/{$wabaId}/message_templates", ['limit' => 250]));
    }

    public function createTemplate(string $wabaId, array $payload): array
    {
        return $this->perform('POST', "/{$wabaId}/message_templates", $payload,
            fn (PendingRequest $g) => $g->post("/{$wabaId}/message_templates", $payload));
    }

    public function deleteTemplate(string $wabaId, string $name): array
    {
        return $this->perform('DELETE', "/{$wabaId}/message_templates", ['name' => $name],
            fn (PendingRequest $g) => $g->delete("/{$wabaId}/message_templates", ['name' => $name]));
    }

    public function getPhoneNumber(string $phoneNumberId): array
    {
        $fields = 'id,display_phone_number,verified_name,quality_rating,throughput,code_verification_status,name_status';

        return $this->perform('GET', "/{$phoneNumberId}", ['fields' => $fields],
            fn (PendingRequest $g) => $g->get("/{$phoneNumberId}", ['fields' => $fields]));
    }

    public function accountHealth(string $wabaId, ?string $phoneNumberId = null, ?string $businessId = null): array
    {
        // WABA-level standing + billing currency.
        $wabaFields = 'id,name,currency,account_review_status,timezone_id';
        $waba = $this->perform('GET', "/{$wabaId}", ['fields' => $wabaFields],
            fn (PendingRequest $g) => $g->get("/{$wabaId}", ['fields' => $wabaFields]));

        $phone = [];
        $limitTier = null;
        if ($phoneNumberId) {
            // Per-number daily messaging limit tier + quality rating.
            $phoneFields = 'display_phone_number,verified_name,quality_rating,messaging_limit_tier,throughput,name_status,code_verification_status';
            $phone = $this->perform('GET', "/{$phoneNumberId}", ['fields' => $phoneFields],
                fn (PendingRequest $g) => $g->get("/{$phoneNumberId}", ['fields' => $phoneFields]));
            $limitTier = $phone['messaging_limit_tier'] ?? null;

            // Meta's BUNDLED field request frequently returns messaging_limit_tier
            // STALE (e.g. a long-raised number still showing TIER_250) or OMITS it
            // entirely — notably for numbers connected via the WhatsApp Business app
            // (coexistence). A dedicated single-field request returns the CURRENT
            // tier, so always re-query it on its own and prefer that fresh value;
            // only fall back to the bundled one if the dedicated call returns nothing.
            try {
                $only = $this->perform('GET', "/{$phoneNumberId}", ['fields' => 'messaging_limit_tier'],
                    fn (PendingRequest $g) => $g->get("/{$phoneNumberId}", ['fields' => 'messaging_limit_tier']));
                $fresh = $only['messaging_limit_tier'] ?? null;
                if (! empty($fresh)) {
                    $limitTier = $fresh;
                }
            } catch (\Throwable $e) {
                // best effort — keep the bundled value
            }
        }

        return [
            'waba' => [
                'id' => $waba['id'] ?? $wabaId,
                'name' => $waba['name'] ?? null,
                'currency' => $waba['currency'] ?? null,
                'account_review_status' => $waba['account_review_status'] ?? null,
            ],
            'phone' => [
                'display_phone_number' => $phone['display_phone_number'] ?? null,
                'verified_name' => $phone['verified_name'] ?? null,
                'quality_rating' => $phone['quality_rating'] ?? null,
                'messaging_limit_tier' => $limitTier,
                'throughput' => $phone['throughput']['level'] ?? null,
                'name_status' => $phone['name_status'] ?? null,
            ],
            // Best-effort credit-line balance. Meta exposes a spendable amount only
            // for businesses funded by a credit line AND only when the token holds
            // business_management — most WABAs are post-paid, so this stays null.
            'balance' => $this->fetchCreditBalance($businessId),
        ];
    }

    /** @return array{amount:?string,currency:?string}|null */
    private function fetchCreditBalance(?string $businessId): ?array
    {
        if (! $businessId) {
            return null;
        }

        try {
            $fields = 'legal_entity_name,currency,balance,max_balance';
            $res = $this->perform('GET', "/{$businessId}/extendedcredits", ['fields' => $fields],
                fn (PendingRequest $g) => $g->get("/{$businessId}/extendedcredits", ['fields' => $fields]));

            $row = $res['data'][0] ?? null;
            if (! is_array($row)) {
                return null;
            }

            $amount = is_scalar($row['balance'] ?? null) ? (string) $row['balance'] : null;
            $currency = is_scalar($row['currency'] ?? null) ? (string) $row['currency'] : null;
            if ($amount === null) {
                return null;
            }

            return ['amount' => $amount, 'currency' => $currency];
        } catch (\Throwable $e) {
            return null;
        }
    }

    public function listPhoneNumbers(string $wabaId): array
    {
        $fields = 'id,display_phone_number,verified_name,quality_rating,code_verification_status';
        $res = $this->perform('GET', "/{$wabaId}/phone_numbers", ['fields' => $fields],
            fn (PendingRequest $g) => $g->get("/{$wabaId}/phone_numbers", ['fields' => $fields]));

        return $res['data'] ?? [];
    }

    public function registerPhoneNumber(string $phoneNumberId, string $pin): array
    {
        $body = ['messaging_product' => 'whatsapp', 'pin' => $pin];

        return $this->perform('POST', "/{$phoneNumberId}/register", $body,
            fn (PendingRequest $g) => $g->post("/{$phoneNumberId}/register", $body));
    }

    public function subscribeApp(string $wabaId): array
    {
        // Subscribe this app to the WABA — required before the app's token can
        // send messages on the WABA's numbers (a common cause of Meta #200).
        return $this->perform('POST', "/{$wabaId}/subscribed_apps", [],
            fn (PendingRequest $g) => $g->post("/{$wabaId}/subscribed_apps"));
    }

    public function uploadMedia(string $phoneNumberId, string $path, string $mime): array
    {
        return $this->perform('POST', "/{$phoneNumberId}/media", ['type' => $mime, 'file' => '<binary>'],
            fn (PendingRequest $g) => $g
                ->asMultipart()
                ->attach('file', file_get_contents($path), basename($path), ['Content-Type' => $mime])
                ->post("/{$phoneNumberId}/media", ['messaging_product' => 'whatsapp', 'type' => $mime]));
    }

    public function uploadTemplateMedia(string $appId, string $content, string $mime, string $fileName, ?string $wabaId = null): string
    {
        // The handle must be created under the app that OWNS the WABA. For
        // manually-connected customer WABAs that is the customer's own app, not
        // our configured META_APP_ID — resolve it from the WABA first.
        $appId = $this->resolveUploadApp($appId, $wabaId);
        if ($appId === '') {
            throw new WhatsAppApiException(
                userMessage: 'Could not determine the Meta app for this WhatsApp account. Re-connect WhatsApp and try again.',
                httpStatus: 422,
                technicalMessage: 'uploadTemplateMedia: no app id resolved (subscribed_apps + debug_token + config all empty)',
            );
        }

        // Meta resumable upload (two steps). Step 1: start a session.
        $start = Http::withToken($this->token)->baseUrl($this->baseUrl)->acceptJson()->timeout($this->timeout)
            ->post("/{$appId}/uploads", [
                'file_name' => $fileName,
                'file_length' => strlen($content),
                'file_type' => $mime,
            ]);

        $sessionId = $start->json('id');
        if ($start->failed() || ! $sessionId) {
            throw new WhatsAppApiException(
                userMessage: 'Could not start the sample upload with Meta. Please try a different file.',
                httpStatus: 502,
                technicalMessage: 'uploads start failed: ' . $start->body(),
            );
        }

        // Step 2: upload the bytes; Meta returns the handle in "h".
        $upload = Http::withHeaders(['Authorization' => 'OAuth ' . $this->token, 'file_offset' => '0'])
            ->baseUrl($this->baseUrl)->timeout(max($this->timeout, 60))
            ->withBody($content, $mime)
            ->post("/{$sessionId}");

        $handle = $upload->json('h');
        if ($upload->failed() || ! $handle) {
            throw new WhatsAppApiException(
                userMessage: 'Could not upload the sample file to Meta. Please try a smaller file.',
                httpStatus: 502,
                technicalMessage: 'uploads body failed: ' . $upload->body(),
            );
        }

        return $handle;
    }

    public function downloadMedia(string $mediaId): array
    {
        $meta = $this->perform('GET', "/{$mediaId}", [],
            fn (PendingRequest $g) => $g->get("/{$mediaId}"));

        $mediaUrl = $meta['url'] ?? null;
        if (! $mediaUrl) {
            throw new WhatsAppApiException(
                userMessage: 'Could not retrieve media URL.',
                httpStatus: 502,
                technicalMessage: "No url in media metadata for {$mediaId}",
            );
        }

        $response = Http::withToken($this->token)
            ->timeout($this->timeout)
            ->get($mediaUrl);

        if ($response->failed()) {
            throw new WhatsAppApiException(
                userMessage: 'Could not download media file.',
                httpStatus: 502,
                technicalMessage: "Media download failed: {$response->status()}",
            );
        }

        return [
            'content' => $response->body(),
            'mime_type' => $meta['mime_type'] ?? null,
            'file_size' => $meta['file_size'] ?? null,
            'sha256' => $meta['sha256'] ?? null,
        ];
    }

    /**
     * Resolve the app id to create a resumable-upload handle under. Primary source
     * is the WABA's subscribed_apps (works with the WABA's own token); then
     * debug_token self-introspection; finally the passed-in fallback (META_APP_ID).
     */
    private function resolveUploadApp(string $fallbackAppId, ?string $wabaId): string
    {
        if ($wabaId) {
            try {
                $res = $this->graph()->get("/{$wabaId}/subscribed_apps");
                $id = $res->json('data.0.whatsapp_business_api_data.id');
                if (! empty($id)) {
                    return (string) $id;
                }
            } catch (\Throwable $e) {
                // fall through to the next source
            }
        }

        try {
            $dbg = $this->graph()->get('/debug_token', ['input_token' => $this->token]);
            $id = $dbg->json('data.app_id');
            if (! empty($id)) {
                return (string) $id;
            }
        } catch (\Throwable $e) {
            // fall through to the configured app id
        }

        return $fallbackAppId;
    }

    /**
     * Execute a Graph call: time it, log it (masked), then either return the JSON
     * body or throw a mapped WhatsAppApiException.
     *
     * @param  Closure(PendingRequest): Response  $call
     */
    private function perform(string $method, string $path, array $bodyForLog, Closure $call): array
    {
        $startedAt = microtime(true);

        try {
            $response = $call($this->graph());
        } catch (ConnectionException $e) {
            $this->log($method, $path, $bodyForLog, null, null, $startedAt);
            throw new WhatsAppApiException(
                userMessage: 'Could not reach WhatsApp. Please try again in a moment.',
                httpStatus: 503,
                technicalMessage: $e->getMessage(),
                previous: $e,
            );
        }

        $json = $response->json() ?? [];
        $this->log($method, $path, $bodyForLog, $response->status(), $json, $startedAt);

        if ($response->failed()) {
            $error = $json['error'] ?? [];
            $code = isset($error['code']) ? (int) $error['code'] : null;

            // For Meta's generic/ambiguous error codes, our mapped message is
            // necessarily vague ("the request was invalid"). Append Meta's own
            // explanation so the business user can see the REAL cause — e.g. a
            // recipient number missing its country code, or a template parameter
            // that doesn't match the approved template — instead of a dead end.
            $userMessage = MetaErrorMapper::message($code);
            $generic = $code === null || in_array($code, [0, 100, 131000, 131008, 131009, 131044], true);
            $detail = $error['error_data']['details'] ?? $error['message'] ?? null;
            if ($generic && is_string($detail) && $detail !== '' && stripos($userMessage, $detail) === false) {
                $userMessage = rtrim($userMessage, '.') . '. Meta: ' . $detail;
            }

            throw new WhatsAppApiException(
                userMessage: $userMessage,
                metaCode: $code,
                httpStatus: MetaErrorMapper::httpStatus($code),
                raw: $json,
                technicalMessage: $error['message'] ?? "Meta API {$response->status()} on {$method} {$path}",
            );
        }

        return $json;
    }

    private function log(string $method, string $path, array $body, ?int $status, ?array $response, float $startedAt): void
    {
        if ($this->logger === null) {
            return;
        }

        ($this->logger)([
            'method' => $method,
            'endpoint' => $path,
            'status_code' => $status,
            'request' => Masker::payload($body),
            'response' => Masker::payload($response ?? []),
            'duration_ms' => (int) round((microtime(true) - $startedAt) * 1000),
            'error_code' => isset($response['error']['code']) ? (string) $response['error']['code'] : null,
        ]);
    }
}
