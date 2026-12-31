<?php

namespace App\Modules\Billing\Services;

use App\Models\SubscriptionNotification;
use App\Models\SubscriptionSetting;
use App\Models\WhatsappPhoneNumber;
use App\Modules\WhatsApp\Services\WhatsAppMessageService;
use Illuminate\Support\Facades\Log;

/**
 * Best-effort WhatsApp delivery of a subscription notification to the CLIENT.
 * Only sends when the super admin has configured a platform WhatsApp sender +
 * approved template in Subscription settings; otherwise it silently does
 * nothing. Never throws — the in-app bell is always the primary channel.
 *
 * The configured template should accept three body variables, in order:
 *   {{1}} = plan name, {{2}} = expiry date, {{3}} = remaining days.
 */
class SubscriptionWhatsAppNotifier
{
    public function __construct(private readonly WhatsAppMessageService $wa)
    {
    }

    public function maybeSend(SubscriptionNotification $n): void
    {
        try {
            if ($n->audience !== 'client' || ! $n->tenant_id) {
                return;
            }

            $settings = SubscriptionSetting::current();
            if (! $settings->whatsapp_enabled || ! $settings->whatsapp_phone_uuid || ! $settings->whatsapp_template) {
                return;
            }

            $to = $this->normalize((string) ($n->tenant?->phone ?? ''));
            if ($to === '') {
                return;
            }

            $phone = WhatsappPhoneNumber::withoutGlobalScopes()
                ->where('uuid', $settings->whatsapp_phone_uuid)
                ->first();
            if (! $phone) {
                return;
            }

            $data = (array) $n->data;
            $components = [[
                'type' => 'body',
                'parameters' => [
                    ['type' => 'text', 'text' => (string) ($data['plan'] ?? 'your plan')],
                    ['type' => 'text', 'text' => (string) ($data['expiry_date'] ?? '')],
                    ['type' => 'text', 'text' => (string) ($data['remaining_days'] ?? '')],
                ],
            ]];

            $this->wa->sendTemplate($phone, $to, $settings->whatsapp_template, $settings->whatsapp_language ?: 'en', $components);
        } catch (\Throwable $e) {
            Log::info('Subscription WhatsApp reminder skipped: ' . $e->getMessage());
        }
    }

    private function normalize(string $phone): string
    {
        $digits = preg_replace('/\D+/', '', $phone) ?? '';
        if ($digits === '') {
            return '';
        }
        // Add India country code when a bare 10-digit number is given.
        if (strlen($digits) === 10) {
            $digits = '91' . $digits;
        }

        return $digits;
    }
}
