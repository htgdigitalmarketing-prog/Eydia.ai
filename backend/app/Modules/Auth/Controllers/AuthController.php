<?php

namespace App\Modules\Auth\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Auth\DTOs\RegisterData;
use App\Modules\Auth\Requests\ForgotPasswordRequest;
use App\Modules\Auth\Requests\LoginRequest;
use App\Modules\Auth\Requests\RegisterRequest;
use App\Modules\Auth\Requests\ResetPasswordRequest;
use App\Modules\Auth\Resources\UserResource;
use App\Modules\Auth\Services\AuthService;
use App\Modules\Auth\Services\OtpService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Password;

class AuthController extends Controller
{
    public function __construct(
        private readonly AuthService $auth,
        private readonly OtpService $otp,
    ) {}

    /** Send a one-time login code to a mobile number. */
    public function requestOtp(Request $request): JsonResponse
    {
        $data = $request->validate([
            'phone' => ['required', 'string', 'max:20'],
            'register' => ['sometimes', 'boolean'],
        ]);

        $register = (bool) ($data['register'] ?? false);
        $result = $this->otp->request($data['phone'], $register);

        $payload = ['message' => $register
            ? 'We sent a verification code to your WhatsApp.'
            : 'If this number is registered, a login code has been sent.'];
        if (! empty($result['dev_code'])) {
            $payload['dev_code'] = $result['dev_code']; // local environment only
        }

        return $this->ok($payload);
    }

    /** Verify the code and log the user in. */
    public function verifyOtp(Request $request): JsonResponse
    {
        $data = $request->validate([
            'phone' => ['required', 'string', 'max:20'],
            'code' => ['required', 'string', 'size:6'],
            'register' => ['sometimes', 'boolean'],
            // Marketing page the signup entered from (HOME / GBP / WHATSAPP).
            'source' => ['sometimes', 'nullable', 'string', 'max:16'],
        ]);

        $result = $this->otp->verify(
            $data['phone'],
            $data['code'],
            (bool) ($data['register'] ?? false),
            $data['source'] ?? null,
        );

        if ($result === 'no_account') {
            return $this->fail('This mobile number is not linked to any account. Save it on your profile (or sign in with email), then try again.', [], 422);
        }
        if ($result === 'ambiguous') {
            return $this->fail('This number is linked to more than one account. Please sign in with email or Google instead.', [], 422);
        }
        if (! ($result instanceof \App\Models\User)) {
            return $this->fail('That code is invalid or has expired. Please try again.', [], 422);
        }

        // Successful OTP proves ownership of this number → log in, then mark verified.
        $payload = $this->auth->loginViaUser($result);
        $result->forceFill(['phone_verified_at' => now()])->saveQuietly();

        return $this->ok($this->authPayload($payload));
    }

    public function register(RegisterRequest $request): JsonResponse
    {
        $result = $this->auth->register(RegisterData::fromArray($request->validated()));

        return $this->ok($this->authPayload($result), 201);
    }

    public function login(LoginRequest $request): JsonResponse
    {
        $result = $this->auth->login($request->string('email'), $request->string('password'));

        return $this->ok($this->authPayload($result));
    }

    public function me(): JsonResponse
    {
        $user = auth('api')->user()->load('tenant');

        return $this->ok(['user' => new UserResource($user)]);
    }

    public function logout(): JsonResponse
    {
        $this->auth->logout();

        return $this->ok(['message' => 'Logged out.']);
    }

    public function refresh(): JsonResponse
    {
        try {
            return $this->ok($this->authPayload($this->auth->refresh()));
        } catch (\PHPOpenSourceSaver\JWTAuth\Exceptions\TokenExpiredException) {
            return $this->fail('Your session has fully expired. Please sign in again.', [], 401, 'token_invalid');
        } catch (\PHPOpenSourceSaver\JWTAuth\Exceptions\JWTException) {
            return $this->fail('Invalid session token.', [], 401, 'token_invalid');
        }
    }

    public function forgotPassword(ForgotPasswordRequest $request): JsonResponse
    {
        $this->auth->sendResetLink($request->string('email'));

        // Constant response regardless of whether the email exists.
        return $this->ok(['message' => 'If the email exists, a reset link has been sent.']);
    }

    public function resetPassword(ResetPasswordRequest $request): JsonResponse
    {
        $this->auth->resetPassword($request->only('email', 'password', 'password_confirmation', 'token'));

        return $this->ok(['message' => 'Password has been reset. You can now log in.']);
    }

    public function updateProfile(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['sometimes', 'string', 'max:255'],
            'email' => ['sometimes', 'email', 'max:255', Rule::unique('users', 'email')->ignore($request->user()->id)->whereNull('deleted_at')],
            'phone' => ['sometimes', 'nullable', 'string', 'max:32'],
            'address' => ['sometimes', 'nullable', 'string', 'max:1000'],
            // Rename the workspace/company (used by OTP-registered "My Workspace").
            'company_name' => ['sometimes', 'string', 'max:255'],
            // A data URL (data:image/...;base64,...) for the profile photo; capped ~2MB.
            'avatar_url' => ['sometimes', 'nullable', 'string', 'max:3000000'],
        ]);

        $user = $request->user();

        // Phone: reject a number already used by another ACTIVE account (so OTP can
        // never open the wrong account), and clear the verified flag when it changes.
        if (array_key_exists('phone', $data)) {
            $new = (string) ($data['phone'] ?? '');
            $newDigits = substr(preg_replace('/\D+/', '', $new), -10);
            $oldDigits = substr(preg_replace('/\D+/', '', (string) $user->phone), -10);

            // Only when the number ACTUALLY changes: the app resends the current phone
            // on every save (e.g. a name-only edit), which must not trip the check.
            if ($newDigits !== $oldDigits) {
                if ($new !== '' && $this->otp->phoneTakenByAnother($new, $user->id)) {
                    throw \Illuminate\Validation\ValidationException::withMessages([
                        'phone' => ['This mobile number is already used by another account.'],
                    ]);
                }
                $user->phone_verified_at = null; // changed → must re-verify by OTP (saved by update() below)
            }
        }

        // company_name lives on the tenant, not the user.
        if (array_key_exists('company_name', $data)) {
            $tenant = $user->tenant;
            if ($tenant) {
                $tenant->update(['company_name' => $data['company_name']]);
            }
            unset($data['company_name']);
        }

        $user->update($data);

        return $this->ok(['user' => new UserResource($user->fresh()->load('tenant'))]);
    }

    public function changePassword(Request $request): JsonResponse
    {
        $user = $request->user();

        // The request is already authenticated by a valid token, so we no longer
        // ask for the current password. This also lets OTP-registered users (who
        // have no password of their own) set one from their profile.
        $request->validate([
            'password' => ['required', 'confirmed', Password::min(8)],
        ]);

        $user->update(['password' => $request->input('password')]);

        return $this->ok(['message' => 'Password changed successfully.']);
    }

    /** Shape the {user, token, ...} service result for the API envelope. */
    private function authPayload(array $result): array
    {
        return [
            'user' => new UserResource($result['user']->load('tenant')),
            'token' => $result['token'],
            'token_type' => $result['token_type'],
            'expires_in' => $result['expires_in'],
        ];
    }
}
