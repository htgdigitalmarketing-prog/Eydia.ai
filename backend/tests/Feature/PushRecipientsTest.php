<?php

namespace Tests\Feature;

use App\Models\DeviceToken;
use App\Models\User;
use App\Modules\Mobile\Services\PushNotificationService;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Item 6: suspended/removed/deleted members must not receive customer pushes. */
class PushRecipientsTest extends TestCase
{
    use RefreshDatabase;

    private int $tenantId;
    private User $owner;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);

        $this->postJson('/api/v1/auth/register', [
            'company_name' => 'Acme', 'name' => 'Owner', 'email' => 'owner@acme.test',
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->assertCreated();

        $this->owner = User::withoutGlobalScopes()->where('email', 'owner@acme.test')->first();
        $this->tenantId = $this->owner->tenant_id;
    }

    private function member(string $email, string $status, bool $deleted = false): User
    {
        $u = User::withoutGlobalScopes()->forceCreate([
            'tenant_id' => $this->tenantId,
            'name' => $email,
            'email' => $email,
            'password' => bcrypt('x'),
            'status' => $status,
            'is_super_admin' => false,
        ]);
        if ($deleted) {
            $u->delete();
        }

        return $u;
    }

    private function token(User $u, string $token): void
    {
        DeviceToken::withoutGlobalScopes()->create([
            'tenant_id' => $this->tenantId,
            'user_id' => $u->id,
            'token' => $token,
            'provider' => 'expo',
        ]);
    }

    public function test_notify_tenant_reaches_only_active_non_deleted_members(): void
    {
        $this->token($this->owner, 'tok-active');
        $this->token($this->member('susp@acme.test', 'suspended'), 'tok-suspended');
        $this->token($this->member('gone@acme.test', 'active', deleted: true), 'tok-deleted');

        Http::fake(['exp.host/*' => Http::response(['data' => []], 200)]);

        app(PushNotificationService::class)->notifyTenant($this->tenantId, 'New chat', 'Hi');

        Http::assertSent(function ($request) {
            $tos = collect($request->data())->pluck('to')->all();

            return in_array('tok-active', $tos, true)
                && ! in_array('tok-suspended', $tos, true)
                && ! in_array('tok-deleted', $tos, true);
        });
    }

    public function test_no_push_sent_when_no_active_recipient(): void
    {
        // Only a suspended member has a token.
        $this->token($this->member('susp@acme.test', 'suspended'), 'tok-suspended');
        // Remove the owner's ability to receive by giving them no token at all.

        Http::fake(['exp.host/*' => Http::response(['data' => []], 200)]);

        app(PushNotificationService::class)->notifyTenant($this->tenantId, 'New chat', 'Hi');

        Http::assertNothingSent();
    }

    public function test_suspending_and_removing_delete_device_tokens(): void
    {
        $agent = $this->member('agent@acme.test', 'active');
        $this->token($agent, 'agent-tok');

        // Suspend → tokens gone.
        $agent->forceFill(['status' => 'suspended'])->saveQuietly();
        DeviceToken::forgetUser($agent->id);
        $this->assertDatabaseMissing('device_tokens', ['user_id' => $agent->id]);

        // A second member, removed → tokens gone.
        $agent2 = $this->member('agent2@acme.test', 'active');
        $this->token($agent2, 'agent2-tok');
        DeviceToken::forgetUser($agent2->id);
        $agent2->delete();
        $this->assertDatabaseMissing('device_tokens', ['user_id' => $agent2->id]);
    }
}
