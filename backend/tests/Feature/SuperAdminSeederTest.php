<?php

namespace Tests\Feature;

use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Database\Seeders\SuperAdminSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class SuperAdminSeederTest extends TestCase
{
    use RefreshDatabase;

    private function asProduction(): void
    {
        $this->app['env'] = 'production';
    }

    /** With config cached, env() is null but config() is baked — the seeder must use config(). */
    public function test_reads_credentials_from_config_not_env(): void
    {
        $this->seed(RolePermissionSeeder::class);
        $this->asProduction();

        // Simulate a cached config: env has nothing, config() carries the real values.
        putenv('SUPER_ADMIN_EMAIL');
        putenv('SUPER_ADMIN_PASSWORD');
        config([
            'superadmin.name' => 'Owner',
            'superadmin.email' => 'owner@eydia.in',
            'superadmin.password' => 'S3cure-Pass!2026',
        ]);

        (new SuperAdminSeeder)->run();

        $this->assertDatabaseHas('users', ['email' => 'owner@eydia.in', 'is_super_admin' => true]);
        $this->assertDatabaseMissing('users', ['email' => 'admin@example.com']);
    }

    /** Production + blank/weak creds + no existing super admin → fail loudly, create nothing. */
    public function test_production_without_credentials_and_no_admin_throws(): void
    {
        $this->asProduction();
        config(['superadmin.email' => '', 'superadmin.password' => '']);

        $this->expectException(\RuntimeException::class);

        try {
            (new SuperAdminSeeder)->run();
        } finally {
            $this->assertDatabaseMissing('users', ['email' => 'admin@example.com']);
            $this->assertSame(0, User::withoutGlobalScopes()->count());
        }
    }

    /** Production + weak password ("password") → treated as weak. No default admin created. */
    public function test_production_weak_password_is_rejected(): void
    {
        $this->asProduction();
        config(['superadmin.email' => 'owner@eydia.in', 'superadmin.password' => 'password']);

        $this->expectException(\RuntimeException::class);

        try {
            (new SuperAdminSeeder)->run();
        } finally {
            $this->assertSame(0, User::withoutGlobalScopes()->where('is_super_admin', true)->count());
        }
    }

    /** Production + blank creds but a super admin already exists → skip quietly, don't break deploys. */
    public function test_production_without_credentials_but_admin_exists_skips(): void
    {
        $this->seed(RolePermissionSeeder::class);
        $existing = User::withoutGlobalScopes()->forceCreate([
            'tenant_id' => null,
            'name' => 'Existing Owner',
            'email' => 'owner@eydia.in',
            'password' => bcrypt('whatever-strong'),
            'is_super_admin' => true,
            'status' => 'active',
        ]);

        $this->asProduction();
        config(['superadmin.email' => '', 'superadmin.password' => '']);

        (new SuperAdminSeeder)->run(); // must NOT throw

        $this->assertDatabaseMissing('users', ['email' => 'admin@example.com']);
        $this->assertSame(1, User::withoutGlobalScopes()->where('is_super_admin', true)->count());
        // Existing password left untouched.
        $this->assertSame($existing->fresh()->password, $existing->password);
    }

    /** Re-deploy with valid env creds must NOT reset an existing admin's password (item C). */
    public function test_existing_admin_password_is_not_reset_on_redeploy(): void
    {
        $this->seed(RolePermissionSeeder::class);
        $existing = User::withoutGlobalScopes()->forceCreate([
            'tenant_id' => null,
            'name' => 'Owner',
            'email' => 'owner@eydia.in',
            'password' => Hash::make('TheirChosenPass!1'), // changed in-app since first deploy
            'is_super_admin' => true,
            'status' => 'active',
        ]);

        $this->asProduction();
        config(['superadmin.email' => 'owner@eydia.in', 'superadmin.password' => 'EnvBootstrap!2026']);

        (new SuperAdminSeeder)->run();

        $fresh = $existing->fresh();
        $this->assertTrue(Hash::check('TheirChosenPass!1', $fresh->password), 'in-app password must survive the deploy');
        $this->assertFalse(Hash::check('EnvBootstrap!2026', $fresh->password), 'env password must not overwrite it');
    }

    /** First-time bootstrap (no admin yet) still creates one with the env password. */
    public function test_first_admin_is_created_with_env_password(): void
    {
        $this->seed(RolePermissionSeeder::class);
        $this->asProduction();
        config(['superadmin.email' => 'owner@eydia.in', 'superadmin.password' => 'EnvBootstrap!2026']);

        (new SuperAdminSeeder)->run();

        $admin = User::withoutGlobalScopes()->where('email', 'owner@eydia.in')->firstOrFail();
        $this->assertTrue(Hash::check('EnvBootstrap!2026', $admin->password));
    }
}
