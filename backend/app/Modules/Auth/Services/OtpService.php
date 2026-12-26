<?php

namespace App\Modules\Auth\Services;

use App\Models\LoginOtp;
use App\Models\User;
use App\Modules\Auth\Actions\RegisterTenantAction;
use App\Modules\Auth\DTOs\RegisterData;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * Issues and checks one-time login codes for mobile-OTP sign-in. Codes are 6
 * digits, valid for 5 minutes, limited to 5 attempts, with a resend cooldown.
 * To avoid leaking which numbers are registered, requesting a code always looks
 * like it succeeded.
 */
class OtpService
{
    private const TTL_MINUTES = 5;
    private const MAX_ATTEMPTS = 5;
    private const RESEND_COOLDOWN_SECONDS = 30;

    public function __construct(
        private readonly OtpSender $sender,
        private readonly RegisterTenantAction $registerTenant,
    ) {}

    /**
     * Generate and send a code. Returns ['dev_code' => string|null] — the code is
     * only echoed back in the local environment so developers can test.
     */
    public function request(string $rawPhone, bool $allowRegister = false): array
    {
        $phone = $this->normalize($rawPhone);
        if ($phone === '') {
            throw ValidationException::withMessages(['phone' => ['Enter a valid mobile number.']]);
        }

        $recent = LoginOtp::where('phone', $phone)
            ->where('created_at', '>', now()->subSeconds(self::RESEND_COOLDOWN_SECONDS))
            ->exists();
        if ($recent) {
            throw ValidationException::withMessages(['phone' => ['Please wait a few seconds before requesting another code.']]);
        }

        $user = $this->findMatchingUsers($phone)->first();
        $code = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);

        LoginOtp::create([
            'phone' => $phone,
            'code_hash' => Hash::make($code),
            'expires_at' => now()->addMinutes(self::TTL_MINUTES),
        ]);

        // Deliver with the FULL number (country code included) so WhatsApp/SMS can
        // reach it. Existing users get it via their account; a NEW number gets it
        // only on a registration request (sent from the platform OTP number / SMS).
        $fullDigits = preg_replace('/\D+/', '', $rawPhone) ?: $phone;
        if ($user) {
            $this->sender->send($user, $fullDigits, $code);
        } elseif ($allowRegister) {
            $this->sender->send(null, $fullDigits, $code);
        }

        // In local/testing, echo the code back so developers can complete the flow
        // without a live SMS/WhatsApp channel. (Never in production.)
        return ['dev_code' => app()->environment(['local', 'testing']) ? $code : null];
    }

    /**
     * Verify a code. Returns the matching User on success, or a reason string:
     *   'invalid'    — no live code, too many attempts, or wrong code
     *   'no_account' — the code was right but no user has this number
     *   'ambiguous'  — several active accounts share this number and none is the
     *                  single phone-verified one, so we refuse rather than guess
     */
    public function verify(string $rawPhone, string $code, bool $allowRegister = false, ?string $source = null): User|string
    {
        $phone = $this->normalize($rawPhone);

        $otp = LoginOtp::where('phone', $phone)
            ->whereNull('consumed_at')
            ->where('expires_at', '>', now())
            ->latest('id')
            ->first();

        if (! $otp || $otp->attempts >= self::MAX_ATTEMPTS) {
            return 'invalid';
        }

        $otp->increment('attempts');

        if (! Hash::check($code, $otp->code_hash)) {
            return 'invalid';
        }

        $otp->update(['consumed_at' => now()]);

        $resolved = $this->resolveAccount($phone);
        if ($resolved === 'ambiguous') {
            return 'ambiguous';
        }
        if ($resolved instanceof User) {
            return $resolved; // may be suspended/disabled — the login step then refuses it
        }

        // Registration-by-OTP: provision a minimal workspace for this number; the
        // customer completes company name / email etc. later from their profile.
        if ($allowRegister) {
            return $this->registerByPhone($rawPhone, $source);
        }

        return 'no_account';
    }

    /** Create a minimal phone-only workspace (details filled later in profile). */
    private function registerByPhone(string $rawPhone, ?string $source = null): User
    {
        $full = preg_replace('/\D+/', '', $rawPhone) ?: '';

        return $this->registerTenant->execute(new RegisterData(
            companyName: 'My Workspace',
            name: 'New User',
            // Synthetic unique placeholder — the customer sets a real email later.
            email: 'otp_' . $full . '@users.eydia.in',
            password: Str::random(40),
            phone: '+' . $full,
            // Marketing page this signup came from — logs a BDM follow-up lead.
            source: $source ?? 'OTHER',
        ));
    }

    /** Is this phone already used by another ACTIVE, non-deleted account (last-10-digit match)? */
    public function phoneTakenByAnother(string $rawPhone, int $exceptUserId): bool
    {
        $phone = $this->normalize($rawPhone);
        if (strlen($phone) < 10) {
            return false;
        }

        return $this->findMatchingUsers($phone)
            ->contains(fn (User $u) => $u->id !== $exceptUserId && $u->isActive());
    }

    /** Digits only; keeps the trailing 10 (local number) as the match key. */
    private function normalize(string $phone): string
    {
        $digits = preg_replace('/\D+/', '', $phone) ?? '';

        return strlen($digits) > 10 ? substr($digits, -10) : $digits;
    }

    /**
     * All NON-DELETED users whose phone ends with these digits (newest login first).
     * Soft-deleted accounts are excluded, so a returning (deleted) user is treated as
     * a brand-new signup rather than re-opening the old, inaccessible account.
     *
     * @return \Illuminate\Support\Collection<int,User>
     */
    private function findMatchingUsers(string $phone): \Illuminate\Support\Collection
    {
        if ($phone === '') {
            return collect();
        }

        // Match suspended/disabled users too, so OTP sign-in REFUSES them (in
        // AuthService::loginViaUser) instead of silently creating a new account.
        $base = User::withoutGlobalScopes()
            ->whereNull('deleted_at')
            ->whereNotNull('phone')
            ->orderByDesc('last_login_at');

        // MySQL/MariaDB: strip the common separators with nested REPLACE (works on
        // every version — no REGEXP_REPLACE, which needs MySQL 8+) and compare the
        // last 10 digits. Other drivers (sqlite in tests) match in PHP.
        if (DB::connection()->getDriverName() === 'mysql') {
            $stripped = "REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(phone,''),'+',''),' ',''),'-',''),'(',''),')','')";

            return (clone $base)->whereRaw("RIGHT($stripped, 10) = ?", [$phone])->get();
        }

        return (clone $base)->get()
            ->filter(fn (User $u) => substr(preg_replace('/\D+/', '', (string) $u->phone), -10) === $phone)
            ->values();
    }

    /**
     * Decide which account an OTP for this number signs into:
     *   - no match        → null (caller may register a new account)
     *   - exactly one     → that account (even if suspended; login then refuses it)
     *   - several matches → the single ACTIVE + phone-verified account, else 'ambiguous'
     *     so we never silently open the wrong account.
     */
    private function resolveAccount(string $phone): User|string|null
    {
        $matches = $this->findMatchingUsers($phone);
        if ($matches->isEmpty()) {
            return null;
        }
        if ($matches->count() === 1) {
            return $matches->first();
        }

        // Only one ACTIVE account on this number (the rest suspended/disabled) → use
        // it; the inactive ones can never log in anyway.
        $active = $matches->filter(fn (User $u) => $u->isActive())->values();
        if ($active->count() === 1) {
            return $active->first();
        }
        if ($active->isEmpty()) {
            return $matches->first(); // none active → login step will refuse it
        }

        // Several active accounts share the number → use the single phone-verified
        // one, else refuse rather than guess.
        $verified = $active->filter(fn (User $u) => $u->phone_verified_at !== null)->values();

        return $verified->count() === 1 ? $verified->first() : 'ambiguous';
    }
}
