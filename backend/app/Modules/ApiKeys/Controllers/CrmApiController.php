<?php

namespace App\Modules\ApiKeys\Controllers;

use App\Models\Contact;
use App\Models\WhatsappPhoneNumber;
use App\Modules\WhatsApp\Services\WhatsAppMessageService;
use App\Support\Http\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Routing\Controller;

/**
 * The public CRM / developer API. Authenticated by a tenant API key (see
 * AuthenticateApiKey middleware), every query is tenant-scoped automatically.
 * Base URL: /api/v1/crm. Header: Authorization: Bearer <api key>.
 */
class CrmApiController extends Controller
{
    use ApiResponse;

    public function __construct(private readonly WhatsAppMessageService $messages) {}

    /** Health/auth check — confirms the key works and names the account. */
    public function ping(Request $request): JsonResponse
    {
        $user = $request->user();
        $tenant = $user->tenant()->first();

        return $this->ok([
            'ok' => true,
            'account' => $tenant?->company_name ?? $tenant?->name,
            'user' => $user->name,
        ]);
    }

    /** List contacts (newest first), optional ?search= and ?limit=. */
    public function contacts(Request $request): JsonResponse
    {
        $limit = min(100, max(1, (int) $request->query('limit', 50)));
        $search = trim((string) $request->query('search', ''));

        $query = Contact::query()->orderByDesc('created_at');
        if ($search !== '') {
            $query->where(function ($q) use ($search) {
                $q->where('name', 'like', "%{$search}%")
                  ->orWhere('phone', 'like', "%{$search}%")
                  ->orWhere('wa_id', 'like', "%{$search}%");
            });
        }

        $contacts = $query->limit($limit)->get()->map(fn (Contact $c) => $this->contactArray($c));

        return $this->ok(['contacts' => $contacts]);
    }

    /** Create or update a contact by phone (so a CRM can push contacts in). */
    public function storeContact(Request $request): JsonResponse
    {
        $data = $request->validate([
            'phone' => ['required', 'string', 'max:32'],
            'name' => ['nullable', 'string', 'max:120'],
            'email' => ['nullable', 'email', 'max:160'],
            'tags' => ['nullable', 'string', 'max:255'],
        ]);

        $digits = preg_replace('/\D+/', '', $data['phone']);
        if ($digits === '') {
            return $this->fail('A valid phone number is required.', [], 422);
        }

        $contact = Contact::firstOrNew(['wa_id' => $digits]);
        $contact->phone = '+' . $digits;
        if (! empty($data['name'])) {
            $contact->name = $data['name'];
        }
        if (! empty($data['email'])) {
            $contact->email = $data['email'];
        }
        if (array_key_exists('tags', $data) && $data['tags'] !== null) {
            $contact->tag_list = $data['tags'];
        }
        if (! $contact->exists) {
            $contact->source = 'api';
        }
        $contact->save();

        return $this->ok(['contact' => $this->contactArray($contact->fresh())], $contact->wasRecentlyCreated ? 201 : 200);
    }

    /**
     * Send a WhatsApp message to a number from the account's WhatsApp number.
     * Body: { to, type: "text"|"template", body?, template?, language? }.
     * Free-form text needs an open 24-hour window on Meta's side; use a template
     * to start a fresh conversation.
     */
    public function sendMessage(Request $request): JsonResponse
    {
        $data = $request->validate([
            'to' => ['required', 'string', 'max:32'],
            'type' => ['nullable', 'in:text,template'],
            'body' => ['required_if:type,text', 'nullable', 'string', 'max:4096'],
            'template' => ['required_if:type,template', 'nullable', 'string', 'max:120'],
            'language' => ['nullable', 'string', 'max:16'],
        ]);

        $type = $data['type'] ?? 'text';
        $to = preg_replace('/\D+/', '', $data['to']);
        if ($to === '') {
            return $this->fail('A valid destination number is required.', [], 422);
        }

        $phone = WhatsappPhoneNumber::query()
            ->orderByDesc('is_default')
            ->orderBy('id')
            ->first();

        if (! $phone) {
            return $this->fail('No WhatsApp number is connected on this account. Connect one in the WhatsApp dashboard first.', [], 422);
        }

        if ($type === 'template') {
            $result = $this->messages->sendTemplate($phone, $to, $data['template'], $data['language'] ?? 'en');
        } else {
            $result = $this->messages->sendText($phone, $to, $data['body']);
        }

        return $this->ok([
            'sent' => true,
            'message_id' => $this->messages->wamid($result),
        ]);
    }

    /** @return array<string,mixed> */
    private function contactArray(Contact $c): array
    {
        return [
            'id' => $c->uuid,
            'name' => $c->name,
            'phone' => $c->phone,
            'wa_id' => $c->wa_id,
            'email' => $c->email,
            'tags' => $c->tag_list,
            'created_at' => $c->created_at?->toIso8601String(),
        ];
    }
}
