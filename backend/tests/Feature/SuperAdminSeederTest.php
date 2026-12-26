<?php

namespace Tests\Feature;

use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Database\Seeders\SuperAdminSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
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
}
