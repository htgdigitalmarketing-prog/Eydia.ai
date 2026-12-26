<?php

namespace App\Modules\WhatsApp\Controllers;

use App\Http\Controllers\Controller;
use App\Models\Contact;
use App\Models\Conversation;
use App\Models\Message;
use App\Models\MessageAttachment;
use App\Models\WhatsappPhoneNumber;
use App\Modules\WhatsApp\Resources\ConversationResource;
use App\Modules\WhatsApp\Resources\MessageResource;
use App\Modules\WhatsApp\Services\WhatsAppMessageService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

class InboxController extends Controller
{
    public function __construct(private readonly WhatsAppMessageService $messages) {}

    /**
     * Agents (no conversations.assign) only work the chats assigned to them;
     * owners/managers, who can hand chats out, see every conversation.
     */
    private function seesOnlyAssigned(): bool
    {
        $user = auth()->user();

        return $user && ! $user->is_super_admin && ! $user->can('conversations.assign');
    }

    /** Block an agent from reaching a conversation that is not theirs. */
    private function guardConversationAccess(Conversation $conversation): void
    {
        if ($this->seesOnlyAssigned() && $conversation->assigned_agent_id !== auth()->id()) {
            abort(403, 'This conversation is not assigned to you.');
        }
    }

    /**
     * Analyse the tenant's recent chats with AI and add interested customers to
     * the Hot List. Queued so the request returns instantly; the Hot List
     * auto-refreshes as hot leads appear.
     */
    public function scanHotLeads(Request $request): JsonResponse
    {
        $this->authorize('conversations.view');

        \Illuminate\Support\Facades\Artisan::queue('hotlist:scan', [
            '--tenant' => $request->user()->tenant_id,
            '--days' => 60,
            '--limit' => 150,
        ]);

        return $this->ok(['message' => 'Scanning your chats for hot leads — new ones will appear here shortly.']);
    }

    public function conversations(Request $request): JsonResponse
    {
        $this->authorize('conversations.view');

        $query = Conversation::with(['contact', 'phoneNumber', 'assignedAgent']);

        // Default: newest chats first, so a brand-new message is never buried behind a
        // long Hot List. Callers that want hot leads on top (the web inbox) pass
        // ?sort=hot; is_hot stays in every response either way.
        if ($request->query('sort') === 'hot') {
            $query->orderByRaw('(SELECT ' . Contact::hotPrioritySql('hc') . ' FROM contacts hc WHERE hc.id = conversations.contact_id LIMIT 1) DESC');
        }
        $query->orderByDesc('last_message_at');

        if ($this->seesOnlyAssigned()) {
            $query->where('assigned_agent_id', auth()->id());
        }

        if ($status = $request->query('status')) {
            $query->where('status', $status);
        }

        if ($search = $request->query('search')) {
            $safe = '%' . $this->escapeLike($search) . '%';
            $query->whereHas('contact', fn ($q) => $q->where('name', 'like', $safe)
                ->orWhere('phone', 'like', $safe)
                ->orWhere('wa_id', 'like', $safe));
        }

        $conversations = $query->paginate($request->integer('per_page', 25));

        return $this->ok([
            'conversations' => ConversationResource::collection($conversations),
            'meta' => [
                'current_page' => $conversations->currentPage(),
                'last_page' => $conversations->lastPage(),
                'total' => $conversations->total(),
                // Account-level Meta block (billing/restriction/policy) on this
                // tenant's WhatsApp number, if any — drives the inbox warning banner
                // so the owner knows NO message will deliver until they fix Meta.
                'account_block' => $this->accountBlock(),
            ],
        ]);
    }

    /**
     * The tenant's WhatsApp number account-level Meta block (billing/restriction/
     * policy), if any — for the inbox warning banner. Returns the first blocked
     * number's code/message/number, or null when everything is healthy.
     */
    private function accountBlock(): ?array
    {
        foreach (WhatsappPhoneNumber::query()->get() as $phone) {
            if ($block = $phone->accountBlock()) {
                return $block + ['number' => $phone->display_phone_number];
            }
        }

        return null;
    }

    public function messages(Request $request, string $conversationUuid): JsonResponse
    {
        $this->authorize('conversations.view');

        $conversation = Conversation::where('uuid', $conversationUuid)->firstOrFail();
        $this->guardConversationAccess($conversation);

        $messages = $conversation->messages()
            ->with(['sender', 'attachments'])
            ->orderByDesc('created_at')
            ->cursorPaginate($request->integer('per_page', 50));

        return $this->ok([
            'messages' => MessageResource::collection($messages),
            'next_cursor' => $messages->nextCursor()?->encode(),
            'has_more' => $messages->hasMorePages(),
        ]);
    }

    public function markRead(Request $request, string $conversationUuid): JsonResponse
    {
        $this->authorize('conversations.view');

        $conversation = Conversation::where('uuid', $conversationUuid)->firstOrFail();
        $this->guardConversationAccess($conversation);
        $conversation->update(['unread_count' => 0]);

        return $this->ok(['message' => 'Conversation marked as read.']);
    }

    public function send(Request $request, string $conversationUuid): JsonResponse
    {
        $this->authorize('conversations.reply');

        $conversation = Conversation::where('uuid', $conversationUuid)
            ->with(['contact', 'phoneNumber'])
            ->firstOrFail();
        $this->guardConversationAccess($conversation);

        $data = $request->validate([
            'type' => ['nullable', 'in:text,template'],
            'body' => ['required_if:type,text', 'nullable', 'string', 'max:4096'],
            'template' => ['required_if:type,template', 'nullable', 'string'],
            'language' => ['nullable', 'string', 'max:16'],
        ]);

        $type = $data['type'] ?? 'text';
        $phone = $conversation->phoneNumber;
        $to = $conversation->contact->wa_id;

        if ($type === 'text') {
            if (! $conversation->windowIsOpen()) {
                return $this->fail('The 24-hour messaging window has expired. Send a template message to re-open the conversation.', [], 422);
            }
            $result = $this->messages->sendText($phone, $to, $data['body']);
        } else {
            $result = $this->messages->sendTemplate(
                $phone, $to,
                $data['template'],
                $data['language'] ?? 'en',
            );
        }

        $wamid = $this->messages->wamid($result);

        $message = Message::create([
            'tenant_id' => $conversation->tenant_id,
            'conversation_id' => $conversation->id,
            'contact_id' => $conversation->contact_id,
            'whatsapp_phone_number_id' => $phone->id,
            'sender_user_id' => $request->user()->id,
            'direction' => Message::DIRECTION_OUTBOUND,
            'type' => $type === 'template' ? 'template' : 'text',
            'body' => $data['body']
                ?? (\App\Models\Template::bodyText($conversation->tenant_id, $data['template'] ?? '', $data['language'] ?? null)
                    ?: '📄 Template: ' . ($data['template'] ?? '')),
            'external_message_id' => $wamid,
            'status' => 'sent',
            'sent_at' => now(),
            'payload' => $result,
        ]);

        $conversation->update([
            'last_message_at' => now(),
            'last_message_preview' => Str::limit($message->body, 100),
            // Owner/agent sent a manual reply → pause the AI chatbot for 15 min
            // (refreshed on each manual message); it resumes automatically after.
            'bot_paused_until' => now()->addMinutes(Conversation::BOT_PAUSE_MINUTES),
        ]);

        return $this->ok(['message' => new MessageResource($message->load(['sender', 'attachments']))]);
    }

    /**
     * Send a pinned location to the customer (lat/lng + optional name/address).
     * Renders as a WhatsApp map card they can open or get directions to.
     */
    public function sendLocation(Request $request, string $conversationUuid): JsonResponse
    {
        $this->authorize('conversations.reply');

        $conversation = Conversation::where('uuid', $conversationUuid)
            ->with(['contact', 'phoneNumber'])
            ->firstOrFail();
        $this->guardConversationAccess($conversation);

        if (! $conversation->windowIsOpen()) {
            return $this->fail('The 24-hour messaging window has expired. Send a template message to re-open the conversation.', [], 422);
        }

        $data = $request->validate([
            'latitude' => ['required', 'numeric', 'between:-90,90'],
            'longitude' => ['required', 'numeric', 'between:-180,180'],
            'name' => ['nullable', 'string', 'max:255'],
            'address' => ['nullable', 'string', 'max:500'],
        ]);

        $phone = $conversation->phoneNumber;
        $to = $conversation->contact->wa_id;
        $lat = (float) $data['latitude'];
        $lng = (float) $data['longitude'];
        $name = $data['name'] ?? null;
        $address = $data['address'] ?? null;

        $result = $this->messages->sendLocation($phone, $to, $lat, $lng, $name, $address);
        $wamid = $this->messages->wamid($result);

        $label = $name ?: ($address ?: sprintf('%.5f, %.5f', $lat, $lng));

        $message = Message::create([
            'tenant_id' => $conversation->tenant_id,
            'conversation_id' => $conversation->id,
            'contact_id' => $conversation->contact_id,
            'whatsapp_phone_number_id' => $phone->id,
            'sender_user_id' => $request->user()->id,
            'direction' => Message::DIRECTION_OUTBOUND,
            'type' => 'location',
            'body' => '📍 ' . $label,
            'external_message_id' => $wamid,
            'status' => 'sent',
            'sent_at' => now(),
            'payload' => [
                'location' => ['latitude' => $lat, 'longitude' => $lng, 'name' => $name, 'address' => $address],
                'result' => $result,
            ],
        ]);

        $conversation->update([
            'last_message_at' => now(),
            'last_message_preview' => Str::limit($message->body, 100),
            // Owner/agent sent a manual reply → pause the AI chatbot for 15 min
            // (refreshed on each manual message); it resumes automatically after.
            'bot_paused_until' => now()->addMinutes(Conversation::BOT_PAUSE_MINUTES),
        ]);

        return $this->ok(['message' => new MessageResource($message->load(['sender', 'attachments']))]);
    }

    private const MEDIA_TYPES = [
        'image' => ['image/jpeg', 'image/png', 'image/webp'],
        'video' => ['video/mp4', 'video/3gpp'],
        'audio' => ['audio/aac', 'audio/mp4', 'audio/mpeg', 'audio/amr', 'audio/ogg', 'audio/opus'],
        // Documents: accept ANY file type (empty list = allow all). WhatsApp's
        // document message supports arbitrary MIME types, and browsers often
        // report uncommon files as application/octet-stream — restricting the
        // list here is what made valid files fail as "unsupported".
        'document' => [],
    ];

    public function sendMedia(Request $request, string $conversationUuid): JsonResponse
    {
        $this->authorize('conversations.reply');

        $conversation = Conversation::where('uuid', $conversationUuid)
            ->with(['contact', 'phoneNumber'])
            ->firstOrFail();
        $this->guardConversationAccess($conversation);

        if (! $conversation->windowIsOpen()) {
            return $this->fail('The 24-hour messaging window has expired. Send a template message to re-open the conversation.', [], 422);
        }

        $request->validate([
            'file' => ['required', 'file', 'max:16384'],
            'media_type' => ['required', 'in:image,video,audio,document'],
            'caption' => ['nullable', 'string', 'max:1024'],
        ]);

        $file = $request->file('file');
        $mediaType = $request->input('media_type');
        $caption = $request->input('caption');
        $mime = $file->getMimeType();

        // The app records voice notes as AAC .m4a. PHP sniffs those by content,
        // not name, and reports them as video/mp4 or audio/x-m4a — neither of which
        // is a valid WhatsApp audio type. Normalise all m4a/mp4 audio containers to
        // audio/mp4 so they pass validation AND are uploaded to Meta with a correct
        // audio content type.
        if ($mediaType === 'audio' && in_array($mime, ['audio/x-m4a', 'audio/m4a', 'video/mp4'], true)) {
            $mime = 'audio/mp4';
        }

        $allowedMimes = self::MEDIA_TYPES[$mediaType];
        if ($allowedMimes !== [] && ! in_array($mime, $allowedMimes, true)) {
            return $this->fail("Invalid file type for {$mediaType}. Got: {$mime}", [], 422);
        }

        $phone = $conversation->phoneNumber;
        $to = $conversation->contact->wa_id;

        $storedPath = $file->store("media/{$conversation->tenant_id}", 'local');

        $result = $this->messages->sendMedia(
            $phone,
            $to,
            $mediaType,
            Storage::disk('local')->path($storedPath),
            $mime,
            $caption,
            $file->getClientOriginalName(),
        );

        $wamid = $this->messages->wamid($result);
        $bodyPreview = $caption ?: "[" . ucfirst($mediaType) . "]";

        $message = Message::create([
            'tenant_id' => $conversation->tenant_id,
            'conversation_id' => $conversation->id,
            'contact_id' => $conversation->contact_id,
            'whatsapp_phone_number_id' => $phone->id,
            'sender_user_id' => $request->user()->id,
            'direction' => Message::DIRECTION_OUTBOUND,
            'type' => $mediaType,
            'body' => $bodyPreview,
            'external_message_id' => $wamid,
            'status' => 'sent',
            'sent_at' => now(),
            'payload' => $result,
        ]);

        MessageAttachment::create([
            'tenant_id' => $conversation->tenant_id,
            'message_id' => $message->id,
            'type' => $mediaType,
            'meta_media_id' => $result['messages'][0]['id'] ?? null,
            'mime_type' => $mime,
            'file_name' => $file->getClientOriginalName(),
            'file_size' => $file->getSize(),
            'storage_disk' => 'local',
            'storage_path' => $storedPath,
            'caption' => $caption,
        ]);

        $conversation->update([
            'last_message_at' => now(),
            'last_message_preview' => Str::limit($bodyPreview, 100),
            // Owner/agent sent a manual reply → pause the AI chatbot for 15 min
            // (refreshed on each manual message); it resumes automatically after.
            'bot_paused_until' => now()->addMinutes(Conversation::BOT_PAUSE_MINUTES),
        ]);

        return $this->ok(['message' => new MessageResource($message->load(['sender', 'attachments']))]);
    }

    /**
     * Owner control over the AI chatbot for a single chat:
     *  - action "resume": clear the pause so the AI answers the next message now.
     *  - action "pause":  mute the AI for this chat (owner is handling it).
     * The AI also resumes on its own 15 min after the owner's last manual message.
     */
    public function botControl(Request $request, string $conversationUuid): JsonResponse
    {
        $this->authorize('conversations.reply');

        $conversation = Conversation::where('uuid', $conversationUuid)->firstOrFail();
        $this->guardConversationAccess($conversation);

        $data = $request->validate(['action' => ['required', 'in:resume,pause']]);

        if ($data['action'] === 'resume') {
            $conversation->update(['bot_paused_until' => null]);
        } else {
            $conversation->pauseBotForHuman();
        }

        return $this->ok([
            'bot_paused' => $conversation->fresh()->botIsPausedForHuman(),
            'bot_paused_until' => $conversation->fresh()->bot_paused_until?->toIso8601String(),
        ]);
    }

    public function deleteMessage(string $conversationUuid, string $messageUuid): JsonResponse
    {
        $this->authorize('whatsapp.manage');

        $conversation = Conversation::where('uuid', $conversationUuid)->firstOrFail();
        $this->guardConversationAccess($conversation);
        $message = $conversation->messages()->where('uuid', $messageUuid)->firstOrFail();

        $message->attachments()->delete();
        $message->delete();

        return $this->ok(['message' => 'Message deleted.']);
    }

    public function media(string $uuid)
    {
        $attachment = MessageAttachment::where('uuid', $uuid)->firstOrFail();

        if (! Storage::disk($attachment->storage_disk)->exists($attachment->storage_path)) {
            abort(404, 'File not found.');
        }

        return Storage::disk($attachment->storage_disk)->response(
            $attachment->storage_path,
            $attachment->file_name,
            ['Content-Type' => $attachment->mime_type]
        );
    }
}