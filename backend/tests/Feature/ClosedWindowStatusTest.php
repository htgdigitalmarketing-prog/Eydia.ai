<?php

namespace Tests\Feature;

use App\Models\Conversation;
use App\Models\Plan;
use App\Models\Subscription;
use App\Models\User;
use App\Models\WhatsappPhoneNumber;
use Database\Seeders\PlanSeeder;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * A closed 24-hour window must return 422 with the helpful message, not a 500.
 * The old code passed 422 as the $errors argument of fail(), which is typed array
 * and caused a TypeError → "Server error".
 */
class ClosedWindowStatusTest extends TestCase
{
    use RefreshDatabase;

    private string $token;
    private User $owner;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
        $this->seed(PlanSeeder::class);

        $this->postJson('/api/v1/auth/register', [
            'company_name' => 'Acme', 'name' => 'Owner', 'email' => 'owner@acme.test',
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->assertCreated();

        $this->owner = User::withoutGlobalScopes()->where('email', 'owner@acme.test')->first();
        Subscription::create([
            'tenant_id' => $this->owner->tenant_id,
            'plan_id' => Plan::where('slug', 'enterprise')->value('id'),
            'status' => 'active',
            'current_period_start' => now(),
            'current_period_end' => now()->addMonth(),
        ]);
        $this->token = auth('api')->login($this->owner);
    }

    private function closedConversation(): Conversation
    {
        $phone = WhatsappPhoneNumber::factory()->create(['tenant_id' => $this->owner->tenant_id]);

        return Conversation::factory()->create([
            'tenant_id' => $this->owner->tenant_id,
            'whatsapp_phone_number_id' => $phone->id,
            'assigned_agent_id' => null,
            'window_expires_at' => now()->subHour(), // closed
        ]);
    }

    private function auth(): static
    {
        return $this->withHeader('Authorization', "Bearer {$this->token}");
    }

    public function test_send_text_on_closed_window_returns_422(): void
    {
        $c = $this->closedConversation();

        $this->auth()
            ->postJson("/api/v1/whatsapp/conversations/{$c->uuid}/send", ['type' => 'text', 'body' => 'hi'])
            ->assertStatus(422)
            ->assertJsonPath('message', 'The 24-hour messaging window has expired. Send a template message to re-open the conversation.');
    }

    public function test_send_location_on_closed_window_returns_422(): void
    {
        $c = $this->closedConversation();

        $this->auth()
            ->postJson("/api/v1/whatsapp/conversations/{$c->uuid}/send-location", ['latitude' => 19.07, 'longitude' => 72.87])
            ->assertStatus(422);
    }
}
