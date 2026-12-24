<?php

namespace App\Modules\WhatsApp\Controllers;

use App\Http\Controllers\Controller;
use App\Models\Conversation;
use App\Models\Message;
use App\Models\WhatsappPhoneNumber;
use App\Modules\WhatsApp\Requests\ConnectManualRequest;
use App\Modules\WhatsApp\Requests\EmbeddedSignupRequest;
use App\Modules\WhatsApp\Resources\WhatsappAccountResource;
use App\Modules\WhatsApp\Resources\WhatsappNumberResource;
use App\Modules\WhatsApp\Services\WhatsAppAccountService;
use App\Modules\WhatsApp\Services\WhatsAppEmbeddedSignupService;
use App\Modules\WhatsApp\Services\WhatsAppMessageService;
use App\Modules\WhatsApp\Services\WhatsAppProviderFactory;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class WhatsAppAccountController extends Controller
{
    public function __construct(
        private readonly WhatsAppAccountService $accounts,
        private readonly WhatsAppEmbeddedSignupService $embedded,
        private readonly WhatsAppMessageService $messages,
    ) {}

    /** Frontend needs the public app id + config id to launch Embedded Signup. */
    public function config(): JsonResponse
    {
        return $this->ok([
            'app_id' => config('services.meta.app_id'),
            'config_id' => config('services.meta.config_id'),
            'api_version' => config('services.meta.api_version', 'v23.0'),
            // Embedded Signup feature type. "" = default (connect NEW numbers not
            // on WhatsApp). "whatsapp_business_app_onboarding" = coexistence, to
            // connect a number already on the WhatsApp Business app. Set via the
            // META_ES_FEATURE_TYPE env (no rebuild needed).
            'es_feature_type' => config('services.meta.es_feature_type', ''),
            'embedded_signup_configured' => $this->embedded->isConfigured(),
        ]);
    }

    public function numbers(Request $request): JsonResponse
    {
        $this->authorize('whatsapp.view');

        return $this->ok([
            'numbers' => WhatsappNumberResource::collection(
                $this->accounts->numbersFor($this->tenantId($request))
            ),
        ]);
    }

    public function accounts(Request $request): JsonResponse
    {
        $this->authorize('whatsapp.view');

        return $this->ok([
            'accounts' => WhatsappAccountResource::collection(
                $this->accounts->accountsFor($this->tenantId($request))
            ),
        ]);
    }

    /**
     * Compact WhatsApp home summary for the mobile app (and web). Free (no plan):
     * connected numbers + inbox/message counts so the dashboard can render before
     * the client buys a plan. Heavier analytics stay on /analytics/*.
     */
    public function overview(Request $request): JsonResponse
    {
        $this->authorize('whatsapp.view');
        $tenantId = $this->tenantId($request);
        $today = now()->startOfDay();

        $numbers = $this->accounts->numbersFor($tenantId);

        return $this->ok([
            'numbers' => WhatsappNumberResource::collection($numbers),
            'numbers_count' => $numbers->count(),
            'default_number' => WhatsappNumberResource::collection(
                $numbers->where('is_default', true)->values()
            )->first(),
            'conversations' => [
                'total' => Conversation::count(),
                'open' => Conversation::where('status', 'open')->count(),
                'unread' => (int) Conversation::sum('unread_count'),
            ],
            'messages_today' => [
                'inbound' => Message::where('direction', 'inbound')->where('created_at', '>=', $today)->count(),
                'outbound' => Message::where('direction', 'outbound')->where('created_at', '>=', $today)->count(),
            ],
        ]);
    }

    /**
     * Live account health from Meta: the WhatsApp number's daily messaging limit,
     * quality rating and account standing. Best-effort — never throws to the UI.
     */
    public function accountHealth(Request $request): JsonResponse
    {
        $this->authorize('whatsapp.view');
        $tenantId = $this->tenantId($request);

        $numbers = $this->accounts->numbersFor($tenantId);
        $number = $numbers->firstWhere('is_default', true) ?? $numbers->first();

        if (! $number) {
            return $this->ok(['connected' => false, 'health' => null]);
        }

        $waba = $number->businessAccount()->first();
        if (! $waba || ! $waba->waba_id) {
            return $this->ok(['connected' => false, 'health' => null]);
        }

        try {
            $provider = app(WhatsAppProviderFactory::class)->for($waba);
            $raw = $provider->accountHealth($waba->waba_id, $number->phone_number_id, $waba->business_portfolio_id);

            $tier = $raw['phone']['messaging_limit_tier'] ?? null;

            // Do NOT fabricate a tier when Meta doesn't report one — previously
            // this assumed TIER_250 for any approved number, which wrongly showed
            // "250 / day" for numbers that Meta had actually raised to 10K/100K.
            // The provider now re-queries the tier on its own request, so a real
            // value usually comes through; when it genuinely doesn't, we show a
            // neutral "as set by Meta" label rather than a wrong number.

            return $this->ok([
                'connected' => true,
                'health' => array_merge($raw, [
                    'daily_messaging_limit' => $this->tierToNumber($tier),
                    'daily_messaging_limit_label' => $this->tierToLabel($tier),
                ]),
            ]);
        } catch (\Throwable $e) {
            return $this->ok(['connected' => true, 'health' => null, 'error' => 'Could not reach Meta right now.']);
        }
    }

    /**
     * Maps Meta's messaging limit tier to a per-day unique-user number
     * (null = unknown, -1 = unlimited). Parses the tier generically (TIER_<n>,
     * with K/M suffixes) so ANY tier Meta reports — including ones not in the
     * classic 250/1K/10K/100K set — shows a real number instead of "As set by Meta".
     */
    private function tierToNumber(?string $tier): ?int
    {
        if (! $tier) {
            return null;
        }
        $t = strtoupper(trim($tier));
        if ($t === 'TIER_UNLIMITED' || $t === 'UNLIMITED') {
            return -1;
        }
        // Accept "TIER_2K", "2K", "TIER_250", "250", "TIER_1M", etc.
        if (preg_match('/(\d+(?:\.\d+)?)\s*([KM]?)/', str_replace('TIER_', '', $t), $m)) {
            $n = (float) $m[1];
            $mult = $m[2] === 'K' ? 1000 : ($m[2] === 'M' ? 1000000 : 1);

            return (int) round($n * $mult);
        }

        return null;
    }

    private function tierToLabel(?string $tier): string
    {
        $n = $this->tierToNumber($tier);
        if ($n === -1) {
            return 'Unlimited';
        }
        if ($n === null) {
            return 'As set by Meta';
        }

        return number_format($n) . ' / day';
    }

    public function connectManual(ConnectManualRequest $request): JsonResponse
    {
        $this->authorize('whatsapp.connect');

        $phone = $this->accounts->connectManual($this->tenantId($request), $request->validated());

        return $this->ok(['number' => new WhatsappNumberResource($phone)], 201);
    }

    public function embeddedSignup(EmbeddedSignupRequest $request): JsonResponse
    {
        $this->authorize('whatsapp.connect');

        $waba = $this->embedded->connect(
            $this->tenantId($request),
            $request->string('code'),
            $request->string('waba_id'),
            $request->input('phone_number_id'),
        );

        $waba->load('phoneNumbers');
        $count = $waba->phoneNumbers->count();
        $message = $count > 0
            ? 'WhatsApp connected — ' . $count . ' number(s) added.'
            : 'WhatsApp Business Account connected, but no phone number was found on it yet. Add and verify a number in Meta WhatsApp Manager, then click “Connect WhatsApp” again to pull it in.';

        return $this->ok([
            'account' => new WhatsappAccountResource($waba),
            'numbers_count' => $count,
            'message' => $message,
        ], 201);
    }

    public function sync(Request $request, WhatsappPhoneNumber $number): JsonResponse
    {
        $this->authorize('whatsapp.manage');

        return $this->ok(['number' => new WhatsappNumberResource($this->accounts->syncNumber($number))]);
    }

    /** Pull in any numbers added to the WABA after connecting (e.g. a real number). */
    public function refreshNumbers(Request $request): JsonResponse
    {
        $this->authorize('whatsapp.manage');

        $added = $this->accounts->refreshNumbers($this->tenantId($request));

        return $this->ok([
            'added' => $added,
            'message' => $added > 0
                ? "Pulled {$added} number(s) from Meta."
                : 'No new numbers found. Add & verify your number in Meta WhatsApp Manager first, then try again.',
        ]);
    }

    public function register(Request $request, WhatsappPhoneNumber $number): JsonResponse
    {
        $this->authorize('whatsapp.manage');
        $request->validate(['pin' => ['required', 'digits:6']]);

        return $this->ok(['number' => new WhatsappNumberResource(
            $this->accounts->registerNumber($number, $request->string('pin'))
        )]);
    }

    /** Subscribe the app to this number's WABA (fixes Meta #200 "no permission to send"). */
    public function subscribeApp(Request $request, WhatsappPhoneNumber $number): JsonResponse
    {
        $this->authorize('whatsapp.manage');
        $this->accounts->subscribeApp($number);

        return $this->ok(['message' => 'App subscribed to the WhatsApp Business Account. Try sending again.']);
    }

    /** Update the WABA access token for a connected number (fixes #200 token issues). */
    public function updateToken(Request $request, WhatsappPhoneNumber $number): JsonResponse
    {
        $this->authorize('whatsapp.manage');
        $request->validate(['access_token' => ['required', 'string', 'min:10']]);

        $waba = $number->businessAccount()->firstOrFail();
        $waba->update(['access_token' => $request->string('access_token')]);

        // Re-subscribe app with the new token.
        try {
            $this->accounts->subscribeApp($number);
        } catch (\Throwable $e) {
            \Log::warning('whatsapp.subscribe_app.failed on token update: ' . $e->getMessage());
        }

        return $this->ok(['message' => 'Access token updated. Try sending again.']);
    }

    public function destroy(Request $request, WhatsappPhoneNumber $number): JsonResponse
    {
        $this->authorize('whatsapp.manage');
        $this->accounts->disconnect($number);

        return $this->ok(['message' => 'WhatsApp number disconnected.']);
    }

    /**
     * Send a real message from this number via the Cloud API.
     * Default is the pre-approved `hello_world` template, which is the only
     * reliable way to *initiate* a chat (free-form text needs an open 24h window).
     */
    public function sendTest(Request $request, WhatsappPhoneNumber $number): JsonResponse
    {
        $this->authorize('whatsapp.manage');

        $data = $request->validate([
            'to' => ['required', 'string', 'max:20'],
            'type' => ['nullable', 'in:template,text'],
            'body' => ['nullable', 'string', 'max:1000'],
            'template' => ['nullable', 'string', 'max:512'],
            'language' => ['nullable', 'string', 'max:16'],
        ]);

        // Meta wants the recipient in E.164 without the leading '+'.
        $to = preg_replace('/\D/', '', $data['to']);

        if (($data['type'] ?? 'template') === 'text') {
            $result = $this->messages->sendText($number, $to, $data['body'] ?? 'Hello from Pizi 👋');
        } else {
            $result = $this->messages->sendTemplate(
                $number,
                $to,
                $data['template'] ?? 'hello_world',
                $data['language'] ?? 'en_US',
            );
        }

        return $this->ok([
            'wamid' => $this->messages->wamid($result),
            'to' => $to,
        ]);
    }

    /** Tenant-scoped actions require an actual tenant (super admin must switch). */
    private function tenantId(Request $request): int
    {
        $id = $request->user()->tenant_id;

        abort_if($id === null, 422, 'Switch to a company account to manage WhatsApp numbers.');

        return $id;
    }
}
