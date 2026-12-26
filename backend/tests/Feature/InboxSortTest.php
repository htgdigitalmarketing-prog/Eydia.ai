<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\Conversation;
use App\Models\User;
use App\Models\WhatsappBusinessAccount;
use App\Models\WhatsappPhoneNumber;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Item 8 — the inbox must not bury a brand-new message behind a long Hot List.
 * The default order is newest-first; hot-first is opt-in via ?sort=hot (used by
 * the web inbox). This covers only the default path — the hot-first SQL is
 * MySQL-only and is exercised in production, not on the SQLite test DB.
 */
class InboxSortTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
    }

    public function test_a_new_message_is_first_by_default_even_behind_many_hot_leads(): void
    {
        $token = $this->postJson('/api/v1/auth/register', [
            'company_name' => 'Acme', 'name' => 'Owner', 'email' => 'owner@acme.test',
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->json('data.token');
        $tid = User::withoutGlobalScopes()->where('email', 'owner@acme.test')->value('tenant_id');

        $waba = WhatsappBusinessAccount::create(['tenant_id' => $tid, 'waba_id' => '100', 'name' => 'Biz']);
        $phone = WhatsappPhoneNumber::create([
            'tenant_id' => $tid, 'whatsapp_business_account_id' => $waba->id,
            'phone_number_id' => 'pn1', 'display_phone_number' => '+911111111111',
        ]);

        // 26 hot leads whose last message is older.
        for ($i = 0; $i < 26; $i++) {
            $c = Contact::create(['tenant_id' => $tid, 'wa_id' => "hot{$i}", 'phone' => '+9190000000' . sprintf('%02d', $i), 'name' => "Hot {$i}", 'tag_list' => 'Hot']);
            Conversation::create([
                'tenant_id' => $tid, 'contact_id' => $c->id, 'whatsapp_phone_number_id' => $phone->id,
                'status' => 'open', 'last_message_at' => now()->subDays(5)->addMinutes($i),
            ]);
        }

        // A brand-new, non-hot chat with the most recent message.
        $new = Contact::create(['tenant_id' => $tid, 'wa_id' => 'new1', 'phone' => '+919999999999', 'name' => 'NewLead']);
        Conversation::create([
            'tenant_id' => $tid, 'contact_id' => $new->id, 'whatsapp_phone_number_id' => $phone->id,
            'status' => 'open', 'last_message_at' => now(),
        ]);

        $res = $this->withHeader('Authorization', "Bearer {$token}")
            ->getJson('/api/v1/whatsapp/conversations')
            ->assertOk();

        // Default (no ?sort) → newest first → the new chat is on top of page 1.
        $this->assertSame('NewLead', $res->json('data.conversations.0.contact.name'));
        $this->assertFalse($res->json('data.conversations.0.contact.is_hot')); // is_hot still returned
    }

    public function test_sort_hot_keeps_hot_leads_on_top(): void
    {
        // The hot-first ordering uses MySQL-only SQL (CAST ... AS UNSIGNED); skip
        // where the test DB is SQLite. On MySQL this asserts a hot lead ranks first.
        if (\DB::connection()->getDriverName() !== 'mysql') {
            $this->markTestSkipped('hot-first ordering is MySQL-only');
        }

        $token = $this->postJson('/api/v1/auth/register', [
            'company_name' => 'Acme', 'name' => 'Owner', 'email' => 'owner@acme.test',
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->json('data.token');
        $tid = User::withoutGlobalScopes()->where('email', 'owner@acme.test')->value('tenant_id');

        $waba = WhatsappBusinessAccount::create(['tenant_id' => $tid, 'waba_id' => '100', 'name' => 'Biz']);
        $phone = WhatsappPhoneNumber::create(['tenant_id' => $tid, 'whatsapp_business_account_id' => $waba->id, 'phone_number_id' => 'pn1', 'display_phone_number' => '+911111111111']);

        $hot = Contact::create(['tenant_id' => $tid, 'wa_id' => 'h', 'phone' => '+910000000001', 'name' => 'HotLead', 'tag_list' => 'Hot']);
        Conversation::create(['tenant_id' => $tid, 'contact_id' => $hot->id, 'whatsapp_phone_number_id' => $phone->id, 'status' => 'open', 'last_message_at' => now()->subDay()]);
        $newish = Contact::create(['tenant_id' => $tid, 'wa_id' => 'n', 'phone' => '+910000000002', 'name' => 'NewLead']);
        Conversation::create(['tenant_id' => $tid, 'contact_id' => $newish->id, 'whatsapp_phone_number_id' => $phone->id, 'status' => 'open', 'last_message_at' => now()]);

        $res = $this->withHeader('Authorization', "Bearer {$token}")
            ->getJson('/api/v1/whatsapp/conversations?sort=hot')
            ->assertOk();

        $this->assertSame('HotLead', $res->json('data.conversations.0.contact.name'));
    }
}
