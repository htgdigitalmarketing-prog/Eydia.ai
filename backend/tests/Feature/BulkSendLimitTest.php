<?php

namespace Tests\Feature;

use App\Models\Plan;
use App\Models\Subscription;
use App\Models\User;
use App\Models\WhatsappBusinessAccount;
use App\Models\WhatsappPhoneNumber;
use Database\Seeders\PlanSeeder;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class BulkSendLimitTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
        $this->seed(PlanSeeder::class);
        config(['services.whatsapp.driver' => 'fake']);
    }

    private function ownerWithNumber(): string
    {
        $token = $this->postJson('/api/v1/auth/register', [
            'company_name' => 'Acme', 'name' => 'Owner', 'email' => 'owner@acme.test',
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->json('data.token');

        $tenantId = User::withoutGlobalScopes()->where('email', 'owner@acme.test')->value('tenant_id');
        Subscription::create([
            'tenant_id' => $tenantId,
            'plan_id' => Plan::where('slug', 'enterprise')->value('id'),
            'status' => 'active',
            'current_period_start' => now(),
            'current_period_end' => now()->addMonth(),
        ]);

        $waba = WhatsappBusinessAccount::create([
            'tenant_id' => $tenantId, 'waba_id' => 'WABA123', 'business_portfolio_id' => 'BP1',
            'name' => 'Acme', 'currency' => 'INR', 'access_token' => 'tok', 'status' => 'connected',
        ]);
        WhatsappPhoneNumber::create([
            'tenant_id' => $tenantId, 'whatsapp_business_account_id' => $waba->id,
            'phone_number_id' => 'PN1', 'display_phone_number' => '15550000000',
            'status' => 'connected', 'is_default' => true,
        ]);

        return $token;
    }

    /** @return string[] */
    private function numbers(int $n): array
    {
        return array_map(fn ($i) => '9199' . str_pad((string) $i, 9, '0', STR_PAD_LEFT), range(1, $n));
    }

    public function test_bulk_send_cap_follows_meta_messaging_limit_tier(): void
    {
        $token = $this->ownerWithNumber();
        $numbers = $this->numbers(100);

        // Lower tier (TIER_50 = 50) → 100 numbers rejected with a clear message.
        config(['services.whatsapp.fake_tier' => 'TIER_50']);
        $this->withToken($token)->postJson('/api/v1/whatsapp/bulk-send', [
            'numbers' => $numbers, 'template' => 'hello_world', 'language' => 'en',
        ])->assertStatus(422)->assertJsonValidationErrors('numbers');

        // Higher tier (TIER_250 = 250) → the same 100 numbers are now accepted,
        // proving the cap follows the live Meta messaging-limit tier.
        config(['services.whatsapp.fake_tier' => 'TIER_250']);
        $this->withToken($token)->postJson('/api/v1/whatsapp/bulk-send', [
            'numbers' => $numbers, 'template' => 'hello_world', 'language' => 'en',
        ])->assertStatus(201);
    }
}
