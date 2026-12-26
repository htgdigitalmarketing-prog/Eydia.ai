<?php

namespace Tests\Feature;

use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/** Item 5: a non-active (suspended/disabled) user must be blocked on every path. */
class AccountStatusAccessTest extends TestCase
{
    use RefreshDatabase;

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
    }

    private function suspend(): void
    {
        $this->owner->forceFill(['status' => 'suspended'])->saveQuietly();
    }

    private function reactivate(): void
    {
        $this->owner->forceFill(['status' => 'active'])->saveQuietly();
    }

    public function test_suspended_user_authenticated_request_is_401(): void
    {
        $token = auth('api')->login($this->owner);

        // Active → /auth/me works.
        $this->withHeader('Authorization', "Bearer {$token}")->getJson('/api/v1/auth/me')->assertOk();

        $this->suspend();

        // Same (still valid) token must now be refused so the app signs out.
        $this->withHeader('Authorization', "Bearer {$token}")->getJson('/api/v1/auth/me')->assertStatus(401);
    }

    public function test_suspended_user_cannot_log_in_or_refresh(): void
    {
        $this->suspend();

        $this->postJson('/api/v1/auth/login', ['email' => 'owner@acme.test', 'password' => 'Password123'])
            ->assertStatus(422);

        $token = auth('api')->login($this->owner);
        auth('api')->logout(); // simulate a token issued earlier, user suspended since
        $this->withHeader('Authorization', "Bearer {$token}")
            ->postJson('/api/v1/auth/refresh')
            ->assertStatus(401);
    }

    public function test_reactivating_restores_access(): void
    {
        $this->suspend();
        $this->postJson('/api/v1/auth/login', ['email' => 'owner@acme.test', 'password' => 'Password123'])
            ->assertStatus(422);

        $this->reactivate();
        $login = $this->postJson('/api/v1/auth/login', ['email' => 'owner@acme.test', 'password' => 'Password123'])
            ->assertOk();

        $token = $login->json('data.token');
        $this->withHeader('Authorization', "Bearer {$token}")->getJson('/api/v1/auth/me')->assertOk();
    }
}
