<?php

namespace Tests\Feature;

use App\Models\Chatbot;
use App\Models\ChatbotRule;
use App\Models\Contact;
use App\Models\Conversation;
use App\Models\Message;
use App\Models\Tenant;
use App\Models\WhatsappPhoneNumber;
use App\Modules\Chatbot\Services\ChatbotEngine;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class ChatbotRuleMediaTest extends TestCase
{
    use RefreshDatabase;

    public function test_keyword_rule_sends_an_image_by_link(): void
    {
        $this->seed(RolePermissionSeeder::class);
        config(['services.whatsapp.driver' => 'fake']);
        // External media URL is downloaded then uploaded to Meta (by id).
        Http::fake(['*' => Http::response('fake-image-bytes', 200, ['Content-Type' => 'image/jpeg'])]);

        $tenant = Tenant::create(['name' => 'Acme', 'slug' => 'acme', 'status' => 'active']);
        // The chatbot only runs for tenants with an active plan.
        \App\Models\Subscription::create([
            'tenant_id' => $tenant->id,
            'plan_id' => \App\Models\Plan::factory()->create()->id,
            'status' => 'active',
            'current_period_start' => now(),
            'current_period_end' => now()->addMonth(),
        ]);
        $phone = WhatsappPhoneNumber::factory()->create(['tenant_id' => $tenant->id]);

        $chatbot = Chatbot::create([
            'tenant_id' => $tenant->id, 'name' => 'Bot', 'is_active' => true, 'ai_enabled' => false,
        ]);
        ChatbotRule::create([
            'tenant_id' => $tenant->id, 'chatbot_id' => $chatbot->id,
            'keyword' => 'catalog', 'match_type' => 'contains',
            'response_type' => 'image', 'media_url' => 'https://example.com/catalog.jpg',
            'response_text' => 'Here is our catalogue!', 'priority' => 10, 'is_active' => true,
        ]);

        $contact = Contact::create([
            'tenant_id' => $tenant->id, 'wa_id' => '919999999999',
            'phone' => '+919999999999', 'name' => 'Atul', 'source' => 'inbound',
        ]);
        $conversation = Conversation::create([
            'tenant_id' => $tenant->id, 'contact_id' => $contact->id,
            'whatsapp_phone_number_id' => $phone->id, 'status' => 'open',
        ]);
        $message = Message::create([
            'tenant_id' => $tenant->id, 'conversation_id' => $conversation->id,
            'contact_id' => $contact->id, 'whatsapp_phone_number_id' => $phone->id,
            'direction' => Message::DIRECTION_INBOUND, 'type' => 'text', 'body' => 'send me the catalog',
            'status' => 'received',
        ]);

        app(ChatbotEngine::class)->handleInbound($phone, $contact, $conversation, 'text', 'send me the catalog', $message);

        $reply = Message::withoutGlobalScopes()
            ->where('direction', Message::DIRECTION_OUTBOUND)->latest('id')->first();

        $this->assertNotNull($reply);
        $this->assertSame('image', $reply->type);
        $this->assertSame('Here is our catalogue!', $reply->body);
    }
}
