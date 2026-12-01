<?php

namespace Tests\Feature;

use App\Models\GbpLocation;
use App\Models\Tenant;
use App\Modules\Gbp\Services\GbpAiService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class BrandedPostImageTest extends TestCase
{
    use RefreshDatabase;

    public function test_branded_post_image_is_composed_with_brand_kit(): void
    {
        Storage::fake('public');

        $tenant = Tenant::create(['name' => 'Acme', 'slug' => 'acme', 'status' => 'active']);
        $location = GbpLocation::create([
            'tenant_id' => $tenant->id,
            'name' => 'Ramjisons Fabrics Studio',
            'rating' => 4.6,
            'review_count' => 50,
        ]);

        $brand = [
            'primary_color' => '#d6148c',
            'secondary_color' => '#9632c8',
            'tagline' => 'Your growth, our digital expertise',
            'phone' => '99588 84713',
            'website' => 'https://ramjisons.com/',
            'email' => 'info@ramjisons.com',
        ];

        $url = app(GbpAiService::class)->generateBrandedPostImage($location, 'Transform Your Online Presence Today', $brand);

        $this->assertNotNull($url, 'Branded image URL should be returned');
        $this->assertStringContainsString('/media/gbp/', $url);

        // The stored file exists on the public disk and is a valid PNG.
        $rel = substr($url, strpos($url, '/media/') + strlen('/media/'));
        $this->assertTrue(Storage::disk('public')->exists($rel));
        $bytes = Storage::disk('public')->get($rel);
        $this->assertSame("\x89PNG", substr($bytes, 0, 4));
    }
}
