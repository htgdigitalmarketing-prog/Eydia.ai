<?php

namespace Tests\Feature;

use App\Models\GbpAutomation;
use App\Models\GbpLocation;
use App\Models\GbpPrivateFeedback;
use App\Models\GbpReview;
use App\Models\Plan;
use App\Models\Subscription;
use App\Models\User;
use Database\Seeders\PlanSeeder;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * QR Review Assistant rating gating: low ratings (1–3★) are captured privately
 * for the owner and NOT posted to Google; high ratings (4–5★) are guided to a
 * public Google review via the AI-suggest flow.
 */
class GbpReviewFeedbackTest extends TestCase
{
    use RefreshDatabase;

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
            'status' => 'active', 'current_period_start' => now(), 'current_period_end' => now()->addMonth(),
        ]);

        $loc = GbpLocation::withoutGlobalScopes()->create([
            'tenant_id' => $this->owner->tenant_id, 'name' => 'VezetoLMS', 'category' => 'Software company',
            'google_location_id' => 'demo-loc-1', 'review_count' => 10,
            'meta' => ['review_url' => 'https://g.page/r/ABCD/review'],
        ]);

        $a = GbpAutomation::forTenant($this->owner->tenant_id);
        $a->forceFill(['gbp_location_id' => $loc->id, 'slug' => 'vezetolms-abc123', 'qr_review_assist' => true])->save();
    }

    public function test_low_rating_is_saved_privately_and_not_posted_to_google(): void
    {
        $this->postJson('/review/vezetolms-abc123/feedback', [
            'rating' => 2, 'notes' => 'Service was slow today.',
        ])->assertOk();

        $this->assertDatabaseHas('gbp_private_feedback', [
            'tenant_id' => $this->owner->tenant_id,
            'rating' => 2,
            'comment' => 'Service was slow today.',
        ]);
        // It must NOT create a public Google review record.
        $this->assertSame(0, GbpReview::withoutGlobalScopes()->count());
    }

    public function test_owner_sees_private_feedback_on_dashboard(): void
    {
        $this->postJson('/review/vezetolms-abc123/feedback', ['rating' => 1, 'notes' => 'Rude staff.'])->assertOk();

        $this->actingAs($this->owner, 'api')
            ->getJson('/api/v1/gbp/private-feedback')
            ->assertOk()
            ->assertJsonPath('data.feedback.0.rating', 1)
            ->assertJsonPath('data.feedback.0.comment', 'Rude staff.');
    }

    public function test_private_feedback_is_scoped_to_its_tenant(): void
    {
        $this->postJson('/review/vezetolms-abc123/feedback', ['rating' => 3, 'notes' => 'Meh.'])->assertOk();

        // A different tenant must not see it.
        $this->postJson('/api/v1/auth/register', [
            'company_name' => 'Other', 'name' => 'Other', 'email' => 'other@x.test',
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->assertCreated();
        $other = User::withoutGlobalScopes()->where('email', 'other@x.test')->first();
        Subscription::create([
            'tenant_id' => $other->tenant_id,
            'plan_id' => Plan::where('slug', 'enterprise')->value('id'),
            'status' => 'active', 'current_period_start' => now(), 'current_period_end' => now()->addMonth(),
        ]);

        $this->actingAs($other, 'api')
            ->getJson('/api/v1/gbp/private-feedback')
            ->assertOk()
            ->assertJsonPath('data.feedback', []);

        $this->assertSame(1, GbpPrivateFeedback::withoutGlobalScopes()->count());
    }
}
