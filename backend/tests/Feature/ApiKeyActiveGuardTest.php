<?php

namespace Tests\Feature;

use App\Models\Tenant;
use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Item B — a CRM API key must stop working once its user, or the company behind
 * it, is no longer active.
 */
class ApiKeyActiveGuardTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
    }

    private function ownerWithKey(): array
    {
        $this->postJson('/api/v1/auth/register', [
            'company_name' => 'Acme', 'name' => 'Owner', 'email' => 'owner@acme.test',
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->assertSuccessful();

        $owner = User::withoutGlobalScopes()->where('email', 'owner@acme.test')->firstOrFail();
        $key = $owner->createToken('crm', ['crm'])->plainTextToken;

        return [$key, $owner];
    }

    private function ping(string $key): \Illuminate\Testing\TestResponse
    {
        return $this->withHeader('Authorization', "Bearer {$key}")->getJson('/api/v1/crm/ping');
    }

    public function test_active_user_and_company_can_use_the_key(): void
    {
        [$key] = $this->ownerWithKey();
        $this->ping($key)->assertOk();
    }

    public function test_suspended_user_key_is_rejected(): void
    {
        [$key, $owner] = $this->ownerWithKey();
        $owner->forceFill(['status' => 'suspended'])->saveQuietly();

        $this->ping($key)->assertStatus(401);
    }

    public function test_suspended_company_key_is_rejected(): void
    {
        [$key, $owner] = $this->ownerWithKey();
        Tenant::withoutGlobalScopes()->where('id', $owner->tenant_id)->update(['status' => 'suspended']);

        $this->ping($key)->assertStatus(403);
    }
}
