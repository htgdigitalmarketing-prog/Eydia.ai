<?php

namespace Tests\Feature;

use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Tests\TestCase;

/**
 * Item 7 (deploy) — the deploy hook must return a non-2xx when a critical step
 * (migrations / bootstrap seeder) fails, so the GitHub `curl -f` step fails the
 * workflow instead of passing silently on a half-applied deploy.
 */
class SystemDeployHookTest extends TestCase
{
    use RefreshDatabase;

    private function withKey(string $key): void
    {
        putenv("DEPLOY_KEY={$key}");
        $_ENV['DEPLOY_KEY'] = $key;
        $_SERVER['DEPLOY_KEY'] = $key;
    }

    protected function tearDown(): void
    {
        // The hook runs config:cache/route:cache; clear them so no cache file leaks
        // into later tests.
        Artisan::call('config:clear');
        Artisan::call('route:clear');
        putenv('DEPLOY_KEY');
        unset($_ENV['DEPLOY_KEY'], $_SERVER['DEPLOY_KEY']);

        parent::tearDown();
    }

    public function test_hook_returns_500_when_a_bootstrap_seeder_fails(): void
    {
        $this->withKey('testdeploykey');
        $this->app['env'] = 'production';
        // Blank super-admin creds + no existing admin → SuperAdminSeeder throws.
        config(['superadmin.email' => '', 'superadmin.password' => '']);

        $this->getJson('/api/v1/system/deploy?key=testdeploykey')
            ->assertStatus(500)
            ->assertJsonPath('success', false);
    }

    public function test_hook_returns_200_on_a_clean_run(): void
    {
        $this->withKey('testdeploykey');
        $this->app['env'] = 'production';
        config(['superadmin.email' => 'owner@eydia.in', 'superadmin.password' => 'Strong-Pass!2026']);

        $this->getJson('/api/v1/system/deploy?key=testdeploykey')
            ->assertOk()
            ->assertJsonPath('success', true);
    }

    public function test_hook_rejects_a_bad_key(): void
    {
        $this->withKey('testdeploykey');

        $this->getJson('/api/v1/system/deploy?key=wrong')->assertStatus(403);
    }
}
