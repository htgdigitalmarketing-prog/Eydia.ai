<?php

namespace App\Modules\WhatsApp\Controllers;

use App\Http\Controllers\Controller;
use App\Models\BulkSend;
use App\Models\WhatsappPhoneNumber;
use App\Modules\WhatsApp\Services\BulkSendService;
use App\Modules\WhatsApp\Services\WhatsAppMessageService;
use App\Modules\WhatsApp\Services\WhatsAppProviderFactory;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

class BulkSendController extends Controller
{
    public function __construct(
        private readonly BulkSendService $service,
        private readonly WhatsAppMessageService $messages,
    ) {}

    public function index(Request $request): JsonResponse
    {
        $this->authorize('whatsapp.manage');

        $sends = BulkSend::with('phoneNumber')
            ->withCount(['recipients as delivered_count' => fn ($q) => $q->where('status', 'delivered')])
            ->orderByDesc('created_at')
            ->paginate($request->integer('per_page', 20));

        foreach ($sends->items() as $send) {
            if ($this->service->claimIfStalled($send)) {
                $this->service->continueAfterResponse($send);
            }
        }

        return $this->ok([
            'bulk_sends' => $sends->items(),
            'meta' => [
                'current_page' => $sends->currentPage(),
                'last_page' => $sends->lastPage(),
                'total' => $sends->total(),
            ],
        ]);
    }

    public function show(string $uuid): JsonResponse
    {
        $this->authorize('whatsapp.manage');

        $send = BulkSend::where('uuid', $uuid)->firstOrFail();

        if ($this->service->claimIfStalled($send)) {
            $this->service->continueAfterResponse($send);
        }

        $send->load(['phoneNumber', 'recipients'])
            ->loadCount(['recipients as delivered_count' => fn ($q) => $q->where('status', 'delivered')]);

        return $this->ok(['bulk_send' => $send]);
    }

    public function store(Request $request): JsonResponse
    {
        $this->authorize('whatsapp.manage');

        $data = $request->validate([
            // Structural ceiling only — the real limit is the number's Meta
            // messaging-limit tier, enforced right below.
            'numbers' => ['required', 'array', 'min:1', 'max:200000'],
            'numbers.*' => ['required', 'string', 'max:20'],
            'template' => ['required', 'string', 'max:512'],
            'language' => ['nullable', 'string', 'max:16'],
            // Ordered BODY variable values ({{1}}, {{2}}, …). Same values go to
            // every recipient (bulk send is one message to many numbers).
            'variables' => ['nullable', 'array', 'max:20'],
            'variables.*' => ['nullable', 'string', 'max:1024'],
            // A media HEADER is supplied either as a public URL or an uploaded
            // media id (from /bulk-send/upload-header). Either one works.
            'header_media_url' => ['nullable', 'url', 'max:2048'],
            'header_media_id' => ['nullable', 'string', 'max:128'],
        ]);

        // Cap the batch to the number's live Meta messaging limit (e.g. 250 / 1K /
        // 10K / 100K / unlimited business-initiated conversations per 24h) instead
        // of a fixed 1,000, so a higher-tier portfolio can send its full allowance.
        $limit = $this->messagingLimit($request->user()->tenant_id);
        if (count($data['numbers']) > $limit) {
            throw \Illuminate\Validation\ValidationException::withMessages([
                'numbers' => ['Your WhatsApp number can start up to ' . number_format($limit)
                    . ' conversations in a rolling 24-hour period (your current Meta messaging limit). '
                    . 'You added ' . number_format(count($data['numbers'])) . ' numbers — send up to '
                    . number_format($limit) . ' at a time. This limit rises automatically as you send more quality messages.'],
            ]);
        }

        $components = [];

        // A media HEADER (image/video/document) must be supplied at send time, or
        // Meta rejects every message — the cause of "request could not be completed".
        $headerFormat = $this->templateHeaderFormat(
            $request->user()->tenant_id, $data['template'], $data['language'] ?? null
        );
        if (in_array($headerFormat, ['IMAGE', 'VIDEO', 'DOCUMENT'], true)) {
            if (empty($data['header_media_url']) && empty($data['header_media_id'])) {
                throw \Illuminate\Validation\ValidationException::withMessages([
                    'header_media_url' => ['This template has an ' . strtolower($headerFormat)
                        . ' header. Upload an image/file or paste a public URL to send it.'],
                ]);
            }
            $mediaKey = strtolower($headerFormat); // image | video | document
            $media = ! empty($data['header_media_id'])
                ? ['id' => $data['header_media_id']]
                : ['link' => $data['header_media_url']];
            $components[] = [
                'type' => 'header',
                'parameters' => [[
                    'type' => $mediaKey,
                    $mediaKey => $media,
                ]],
            ];
        }

        // Build the Meta template "components" payload for body variables.
        $variables = $data['variables'] ?? [];
        if (! empty($variables)) {
            $components[] = [
                'type' => 'body',
                'parameters' => array_map(
                    fn ($v) => ['type' => 'text', 'text' => (string) $v],
                    array_values($variables)
                ),
            ];
        }

        $result = $this->service->send(
            tenantId: $request->user()->tenant_id,
            userId: $request->user()->id,
            numbers: $data['numbers'],
            template: $data['template'],
            language: $data['language'] ?? 'en_US',
            components: $components,
        );

        return $this->ok(['bulk_send' => $result], 201);
    }

    /**
     * The tenant's active number's live Meta messaging limit (unique customers it
     * can start a conversation with per rolling 24h). When the tier IS known we cap
     * at exactly that allowance (so e.g. a 10K number can send its full 10,000).
     * When the tier can't be read we do NOT impose a low cap — we let the batch
     * through up to the structural ceiling and let Meta enforce the real limit,
     * rather than artificially blocking at 1,000. "Unlimited" → the structural max.
     */
    private function messagingLimit(int $tenantId): int
    {
        // No artificial cap when the tier is unknown — match whatever the
        // customer's own WhatsApp Business account actually allows.
        $fallback = 200000;
        try {
            // Same number the bulk send will actually use.
            $phone = WhatsappPhoneNumber::withoutGlobalScopes()
                ->where('tenant_id', $tenantId)
                ->whereIn('status', ['connected', 'registered'])
                ->orderByDesc('is_default')
                ->first();
            if (! $phone) {
                return $fallback;
            }
            $waba = $phone->businessAccount()->first();
            if (! $waba || ! $waba->waba_id) {
                return $fallback;
            }

            $provider = app(WhatsAppProviderFactory::class)->for($waba);
            $raw = $provider->accountHealth($waba->waba_id, $phone->phone_number_id, $waba->business_portfolio_id);
            $tier = $raw['phone']['messaging_limit_tier'] ?? null;

            return match ($tier) {
                'TIER_50' => 50,
                'TIER_250' => 250,
                'TIER_1K' => 1000,
                'TIER_10K' => 10000,
                'TIER_100K' => 100000,
                'TIER_UNLIMITED' => 200000,
                // Meta leaves the tier blank until a number has sent enough. Don't
                // block at a low number in that case — allow the full batch and let
                // Meta's own per-message limit decide what actually goes out.
                default => $fallback,
            };
        } catch (\Throwable $e) {
            Log::warning('bulk messaging-limit lookup failed: ' . $e->getMessage());

            return $fallback;
        }
    }

    /** Upload a local header image/video/document to Meta; returns a media id. */
    public function uploadHeader(Request $request): JsonResponse
    {
        $this->authorize('whatsapp.manage');

        $request->validate([
            'file' => ['required', 'file', 'max:16384', 'mimes:jpg,jpeg,png,mp4,pdf'],
        ]);

        $phone = WhatsappPhoneNumber::where('tenant_id', $request->user()->tenant_id)
            ->whereIn('status', ['connected', 'registered'])
            ->orderByDesc('is_default')
            ->first();

        if (! $phone) {
            return $this->fail('Connect and register a WhatsApp number before uploading media.', [], 422);
        }

        $file = $request->file('file');

        try {
            $mediaId = $this->messages->uploadMediaFile($phone, $file->getRealPath(), $file->getMimeType() ?: 'application/octet-stream');
        } catch (\Throwable $e) {
            return $this->fail('Could not upload the image to WhatsApp: ' . $e->getMessage(), [], 422);
        }

        if (! $mediaId) {
            return $this->fail('WhatsApp did not return a media id. Please try a different file.', [], 422);
        }

        return $this->ok(['media_id' => $mediaId]);
    }

    /** Re-send only the failed numbers of a bulk send (no re-entry needed). */
    public function retry(string $uuid): JsonResponse
    {
        $this->authorize('whatsapp.manage');

        $send = BulkSend::where('uuid', $uuid)->firstOrFail();
        $result = $this->service->retryFailed($send);

        $result->load(['phoneNumber', 'recipients'])
            ->loadCount(['recipients as delivered_count' => fn ($q) => $q->where('status', 'delivered')]);

        return $this->ok(['bulk_send' => $result]);
    }

    /** HEADER format (TEXT/IMAGE/VIDEO/DOCUMENT) of a template, or null if none. */
    private function templateHeaderFormat(int $tenantId, string $name, ?string $language): ?string
    {
        $template = \App\Models\Template::withoutGlobalScopes()
            ->where('tenant_id', $tenantId)
            ->where('name', $name)
            ->when($language, fn ($q) => $q->where('language', $language))
            ->with('components')
            ->first();

        if (! $template) {
            return null;
        }

        $header = $template->components->firstWhere('type', 'HEADER');

        return $header?->format ? strtoupper($header->format) : null;
    }
}
