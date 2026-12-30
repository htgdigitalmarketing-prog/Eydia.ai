<?php

namespace Tests\Feature;

use App\Models\GbpLocation;
use App\Models\Plan;
use App\Models\Subscription;
use App\Models\User;
use Database\Seeders\PlanSeeder;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * The Brand Kit "Image style prompt" is saved and returned so it can steer AI
 * post-image generation for the business.
 */
class GbpBrandImagePromptTest extends TestCase
{
    use RefreshDatabase;

    public function test_brand_image_prompt_is_saved_and_returned(): void
    {
        $this->seed(RolePermissionSeeder::class);
        $this->seed(PlanSeeder::class);

        $this->postJson('/api/v1/auth/register', [
            'company_name' => 'Acme', 'name' => 'Owner', 'email' => 'owner@acme.test',
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->assertCreated();
        $owner = User::withoutGlobalScopes()->where('email', 'owner@acme.test')->first();
        Subscription::create([
            'tenant_id' => $owner->tenant_id,
            'plan_id' => Plan::where('slug', 'enterprise')->value('id'),
            'status' => 'active', 'current_period_start' => now(), 'current_period_end' => now()->addMonth(),
        ]);
        GbpLocation::withoutGlobalScopes()->create([
            'tenant_id' => $owner->tenant_id, 'name' => 'Help Together Group', 'category' => 'Marketing agency',
            'google_location_id' => 'demo-loc-1', 'review_count' => 5,
        ]);

        $this->actingAs($owner, 'api')
            ->putJson('/api/v1/gbp/automation', [
                'brand' => ['image_prompt' => 'Festive Indian style, warm colours, real people.'],
            ])
            ->assertOk()
            ->assertJsonPath('data.brand.image_prompt', 'Festive Indian style, warm colours, real people.');

        $this->actingAs($owner, 'api')
            ->getJson('/api/v1/gbp/automation')
            ->assertOk()
            ->assertJsonPath('data.brand.image_prompt', 'Festive Indian style, warm colours, real people.');
    }
}
