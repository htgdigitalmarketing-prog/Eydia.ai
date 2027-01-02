<?php

namespace Tests\Feature;

use App\Models\Tenant;
use App\Models\User;
use Database\Seeders\PlanSeeder;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Deleting a company must not leave its users able to sign in to a workspace
 * that no longer exists — which previously dead-ended every request on
 * "No tenant is associated with this account". The users are soft-deleted on
 * company deletion, and any user whose workspace is gone is signed out cleanly
 * (401) rather than hitting the 403 dead-end.
 */
class CompanyDeletionTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
        $this->seed(PlanSeeder::class);
    }

    private function superAdmin(): User
    {
        $u = new User(['tenant_id' => null, 'name' => 'Root', 'email' => 'root@eydia.test', 'status' => 'active']);
        $u->password = 'secret123';
        $u->is_super_admin = true;
        $u->email_verified_at = now();
        $u->save();

        return $u;
    }

    private function registerOwner(): User
    {
        $this->postJson('/api/v1/auth/register', [
            'company_name' => 'Acme', 'name' => 'Owner', 'email' => 'owner@acme.test',
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->assertCreated();

        return User::withoutGlobalScopes()->where('email', 'owner@acme.test')->first();
    }

    public function test_deleting_a_company_soft_deletes_its_users(): void
    {
        $owner = $this->registerOwner();
        $tenant = Tenant::withoutGlobalScopes()->find($owner->tenant_id);

        $this->actingAs($this->superAdmin(), 'api')
            ->deleteJson("/api/v1/admin/companies/{$tenant->uuid}")
            ->assertOk();

        $this->assertTrue(Tenant::withTrashed()->withoutGlobalScopes()->find($tenant->id)->trashed());
        $this->assertTrue(User::withTrashed()->withoutGlobalScopes()->find($owner->id)->trashed());
    }

    public function test_user_whose_workspace_is_deleted_is_signed_out(): void
    {
        $owner = $this->registerOwner();

        // Simulate the workspace being gone (e.g. deleted) while the user row
        // is still active — the pre-fix orphaned state.
        Tenant::withoutGlobalScopes()->where('id', $owner->tenant_id)->delete();

        $this->actingAs($owner, 'api')
            ->getJson('/api/v1/billing/plans')
            ->assertStatus(401)
            ->assertJsonPath('code', 'account_inactive');
    }
}
