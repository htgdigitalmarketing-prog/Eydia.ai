<?php

namespace App\Modules\Auth\Services;

use App\Models\User;
use App\Modules\Auth\Actions\RegisterTenantAction;
use App\Modules\Auth\DTOs\RegisterData;
use App\Support\Services\BaseService;
use Illuminate\Support\Facades\Password;
use Illuminate\Validation\ValidationException;

class AuthService extends BaseService
{
    public function __construct(
        private readonly RegisterTenantAction $registerTenant,
    ) {}

    /** Register a tenant + owner and return {user, token} for immediate login. */
    public function register(RegisterData $data): array
    {
        $user = $this->registerTenant->execute($data);
        $token = auth('api')->login($user);

        return $this->tokenResponse($user, $token);
    }

    /** Attempt credentials; throws a validation error on failure. */
    public function login(string $email, string $password): array
    {
        $token = auth('api')->attempt(['email' => $email, 'password' => $password]);

        if ($token === false) {
            throw ValidationException::withMessages([
                'email' => ['These credentials do not match our records.'],
            ]);
        }

        /** @var User $user */
        $user = auth('api')->user();

        if (! $user->isActive()) {
            auth('api')->logout();
            throw ValidationException::withMessages([
                'email' => ['This account is not active. Please contact your administrator.'],
            ]);
        }

        $user->forceFill(['last_login_at' => now()])->saveQuietly();

        return $this->tokenResponse($user, $token);
    }

    /** Issue a token for a user who authenticated some other way (e.g. mobile OTP). */
    public function loginViaUser(User $user): array
    {
        if (! $user->isActive()) {
            throw ValidationException::withMessages([
                'phone' => ['This account is not active. Please contact your administrator.'],
            ]);
        }

        $token = auth('api')->login($user);
        $user->forceFill(['last_login_at' => now()])->saveQuietly();

        return $this->tokenResponse($user, $token);
    }

    public function logout(): void
    {
        auth('api')->logout();
    }

    /**
     * Refresh the access token. Works for a valid token AND for an expired one
     * that is still inside the refresh window (so the mobile app keeps users
     * signed in). Throws TokenExpiredException when the token is beyond the
     * refresh window, or JWTException when it is malformed/invalid.
     */
    public function refresh(): array
    {
        $token = auth('api')->refresh();
        $user = auth('api')->setToken($token)->user();

        // A suspended/disabled (or vanished) user must not be able to refresh into a
        // fresh token. Treat it like an invalid session → the controller returns 401.
        if (! $user || ! $user->isActive()) {
            auth('api')->logout();
            throw new \PHPOpenSourceSaver\JWTAuth\Exceptions\JWTException('Account is not active.');
        }

        return $this->tokenResponse($user, $token);
    }

    /** Send a password-reset link. Always reports success to avoid user enumeration. */
    public function sendResetLink(string $email): void
    {
        Password::sendResetLink(['email' => $email]);
    }

    public function resetPassword(array $credentials): void
    {
        $status = Password::reset($credentials, function (User $user, string $password) {
            $user->forceFill(['password' => $password])->save();
        });

        if ($status !== Password::PasswordReset) {
            throw ValidationException::withMessages([
                'email' => [__($status)],
            ]);
        }
    }

    private function tokenResponse(User $user, string $token): array
    {
        return [
            'user' => $user,
            'token' => $token,
            'token_type' => 'bearer',
            'expires_in' => auth('api')->factory()->getTTL() * 60,
        ];
    }
}
