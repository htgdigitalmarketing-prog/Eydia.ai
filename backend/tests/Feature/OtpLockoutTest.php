<?php

namespace Tests\Feature;

use App\Models\User;
use App\Modules\Auth\Services\OtpService;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Item 3 — OTP lockout fixes:
 *  a) register refuses a number already on an ACTIVE account;
 *  b) a profile save only runs the duplicate check when the number actually changed
 *     (the app resends the phone on every save);
 *  c) when one active account shares a number with suspended/disabled ones, OTP
 *     signs into the active one instead of refusing as "ambiguous".
 */
class OtpLockoutTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
    }

    private function register(string $email, ?string $phone = null, ?string $expectPhone = null): array
    {
        $res = $this->postJson('/api/v1/auth/register', array_filter([
            'company_name' => 'Co', 'name' => 'Owner', 'email' => $email,
            'password' => 'Password123', 'password_confirmation' => 'Password123', 'phone' => $phone,
        ]));

        return [$res, User::withoutGlobalScopes()->where('email', $email)->first()];
    }

    // 3a ----------------------------------------------------------------------

    public function test_register_rejects_a_number_already_on_an_active_account(): void
    {
        $this->register('a@acme.test', '+919876543210');

        [$res] = $this->register('b@acme.test', '+919876543210');
        $res->assertStatus(422)->assertJsonValidationErrors(['phone']);
    }

    public function test_register_allows_a_number_only_on_a_suspended_account(): void
    {
        [, $a] = $this->register('a@acme.test', '+919876543210');
        $a->forceFill(['status' => 'suspended'])->saveQuietly();

        [$res] = $this->register('b@acme.test', '+919876543210');
        $res->assertSuccessful();
    }

    // 3b ----------------------------------------------------------------------

    public function test_name_only_save_is_allowed_even_when_the_number_is_shared(): void
    {
        // Two active accounts already share a number (a pre-existing live situation).
        [, $a] = $this->register('a@acme.test', '+919876543210');
        [, $b] = $this->register('b@acme.test');
        $b->forceFill(['phone' => '+919876543210'])->saveQuietly();

        // B saves profile with the SAME number (unchanged) + a new name → allowed.
        $this->actingAs($b->fresh(), 'api')
            ->putJson('/api/v1/auth/profile', ['name' => 'Renamed', 'phone' => '9876543210'])
            ->assertOk();
    }

    // 3c ----------------------------------------------------------------------

    public function test_otp_opens_the_single_active_account_among_suspended_ones(): void
    {
        [, $active] = $this->register('active@acme.test', '+919876543210');
        [, $suspended] = $this->register('susp@acme.test');
        $suspended->forceFill(['phone' => '+919876543210', 'status' => 'suspended'])->saveQuietly();

        $code = app(OtpService::class)->request('9876543210')['dev_code'];
        $this->postJson('/api/v1/auth/otp/verify', ['phone' => '9876543210', 'code' => $code])
            ->assertOk()
            ->assertJsonPath('data.user.email', 'active@acme.test');
    }
}
