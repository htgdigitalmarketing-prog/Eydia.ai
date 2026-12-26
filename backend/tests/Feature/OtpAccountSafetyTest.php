<?php

namespace Tests\Feature;

use App\Models\User;
use App\Modules\Auth\Services\OtpService;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Item 7 (OTP must not open the wrong account) + Item 3 (a deleted user can
 * return). None of this touches the web app: web sign-in is email/password and
 * these endpoints keep their paths, fields and responses.
 */
class OtpAccountSafetyTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(RolePermissionSeeder::class);
    }

    private function registerOwner(string $email, ?string $phone = null): User
    {
        $this->postJson('/api/v1/auth/register', [
            'company_name' => 'Co ' . $email, 'name' => 'Owner', 'email' => $email,
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->assertSuccessful();

        $user = User::withoutGlobalScopes()->where('email', $email)->firstOrFail();
        if ($phone !== null) {
            $user->forceFill(['phone' => $phone])->saveQuietly();
        }

        return $user->refresh();
    }

    private function code(string $phone, bool $register = false): string
    {
        return app(OtpService::class)->request($phone, $register)['dev_code'];
    }

    // ---- Item 7 --------------------------------------------------------------

    public function test_otp_sign_in_marks_the_phone_verified(): void
    {
        $owner = $this->registerOwner('v@acme.test', '+919876543210');

        $this->postJson('/api/v1/auth/otp/verify', ['phone' => '9876543210', 'code' => $this->code('9876543210')])
            ->assertOk();

        $this->assertNotNull($owner->refresh()->phone_verified_at);
    }

    public function test_profile_rejects_a_phone_used_by_another_active_account(): void
    {
        $this->registerOwner('a@acme.test', '+919876543210');
        $tokenB = $this->postJson('/api/v1/auth/register', [
            'company_name' => 'B', 'name' => 'B', 'email' => 'b@acme.test',
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->json('data.token');

        // B tries to grab A's number → 422 under errors.phone, nothing changed.
        $this->withHeader('Authorization', "Bearer {$tokenB}")
            ->putJson('/api/v1/auth/profile', ['phone' => '98765 43210'])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['phone']);
    }

    public function test_profile_allows_a_free_number_and_clears_verification_on_change(): void
    {
        $owner = $this->registerOwner('c@acme.test', '+919876543210');
        $owner->forceFill(['phone_verified_at' => now()])->saveQuietly();
        $token = $this->postJson('/api/v1/auth/login', ['email' => 'c@acme.test', 'password' => 'Password123'])->json('data.token');

        $this->withHeader('Authorization', "Bearer {$token}")
            ->putJson('/api/v1/auth/profile', ['phone' => '+919000000000'])
            ->assertOk();

        $owner->refresh();
        $this->assertSame('+919000000000', $owner->phone);
        $this->assertNull($owner->phone_verified_at); // changed number must be re-verified
    }

    public function test_shared_number_signs_into_the_single_verified_account(): void
    {
        $a = $this->registerOwner('share-a@acme.test', '+919876543210');
        $b = $this->registerOwner('share-b@acme.test', '+919876543210');
        $a->forceFill(['phone_verified_at' => now()])->saveQuietly();

        $this->postJson('/api/v1/auth/otp/verify', ['phone' => '9876543210', 'code' => $this->code('9876543210')])
            ->assertOk()
            ->assertJsonPath('data.user.email', 'share-a@acme.test');
    }

    public function test_shared_number_with_no_single_verified_account_is_refused(): void
    {
        $this->registerOwner('amb-a@acme.test', '+919876543210');
        $this->registerOwner('amb-b@acme.test', '+919876543210');

        $this->postJson('/api/v1/auth/otp/verify', ['phone' => '9876543210', 'code' => $this->code('9876543210')])
            ->assertStatus(422)
            ->assertJsonFragment(['message' => 'This number is linked to more than one account. Please sign in with email or Google instead.']);
    }

    // ---- Item 3 --------------------------------------------------------------

    public function test_deleted_user_can_sign_up_again_via_otp(): void
    {
        // An OTP-registered user, then deleted.
        $this->postJson('/api/v1/auth/otp/verify', ['phone' => '919111122223', 'code' => $this->code('919111122223', true), 'register' => true])->assertOk();
        $old = User::withoutGlobalScopes()->where('phone', '+919111122223')->firstOrFail();
        $old->delete();
        \App\Models\LoginOtp::query()->delete(); // clear the first code so the cooldown doesn't block

        // Signing up again on the same number yields a brand-new, usable account.
        $token = $this->postJson('/api/v1/auth/otp/verify', ['phone' => '919111122223', 'code' => $this->code('919111122223', true), 'register' => true])
            ->assertOk()->json('data.token');

        $this->withHeader('Authorization', "Bearer {$token}")->getJson('/api/v1/auth/me')->assertOk();
        $fresh = User::withoutGlobalScopes()->where('phone', '+919111122223')->whereNull('deleted_at')->firstOrFail();
        $this->assertNotSame($old->id, $fresh->id);
    }

    public function test_deleted_owner_email_can_register_again(): void
    {
        $old = $this->registerOwner('return@acme.test');
        $old->delete();

        // Same email registers cleanly (soft-deleted row is ignored).
        $this->postJson('/api/v1/auth/register', [
            'company_name' => 'Return', 'name' => 'Return', 'email' => 'return@acme.test',
            'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->assertSuccessful();

        $fresh = User::withoutGlobalScopes()->where('email', 'return@acme.test')->whereNull('deleted_at')->firstOrFail();
        $this->assertNotSame($old->id, $fresh->id);
    }
}
