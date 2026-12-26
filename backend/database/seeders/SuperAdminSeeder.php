<?php

namespace Database\Seeders;

use App\Models\User;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;

/**
 * Bootstraps a single platform super admin (tenant_id null).
 *
 * Credentials are read via config('superadmin.*') — NOT env() — because the
 * deploy hook caches the config, and a cached-config process never loads .env
 * (so env() would return null here and the old code fell back to the public
 * default admin@example.com / "password"). config() stays correct cached or not.
 *
 * Production rules:
 *  - No admin@example.com / "password" fallback.
 *  - Missing or weak credentials: if a super admin already exists, skip with a
 *    warning (don't break deploys); if none exists, fail loudly so the operator
 *    sets real credentials.
 * Outside production a documented default is kept for local convenience.
 */
class SuperAdminSeeder extends Seeder
{
    /** Passwords too well-known to ever allow in production. */
    private const WEAK_PASSWORDS = ['', 'password', 'secret', 'changeme', 'admin', 'admin123', '12345678'];

    public function run(): void
    {
        $name = (string) (config('superadmin.name') ?: 'Super Admin');
        $email = trim((string) config('superadmin.email'));
        $password = (string) config('superadmin.password');

        // Local/dev convenience: a documented default so a fresh clone can log in.
        // Never applied in production (handled by the guard below).
        if (! app()->environment('production')) {
            $email = $email !== '' ? $email : 'admin@example.com';
            $this->upsert($name, $email, $password !== '' ? $password : 'password', syncExisting: $password !== '');

            return;
        }

        // --- Production ---
        $weak = $email === '' || in_array(mb_strtolower(trim($password)), self::WEAK_PASSWORDS, true);
        $superAdminExists = User::withoutGlobalScopes()->where('is_super_admin', true)->exists();

        if ($weak) {
            if ($superAdminExists) {
                $msg = 'SuperAdminSeeder: SUPER_ADMIN_EMAIL/PASSWORD missing or weak — skipping (a super admin already exists).';
                $this->command?->warn($msg);
                Log::warning($msg);

                return;
            }

            throw new \RuntimeException(
                'Cannot bootstrap the first super admin: set SUPER_ADMIN_EMAIL and a strong, unique '
                . 'SUPER_ADMIN_PASSWORD in .env, then re-run the seeder.'
            );
        }

        // Only set the password when CREATING the first admin. An existing admin's
        // password must survive every re-deploy (they may have changed it in-app) —
        // re-seeding here must never reset it back to the .env value.
        $this->upsert($name, $email, $password, syncExisting: false);
    }

    /**
     * Create the super admin, or update an existing one. The password is only
     * overwritten when $syncExisting is true (so a blank env value never clobbers
     * an existing account's password).
     */
    private function upsert(string $name, string $email, string $password, bool $syncExisting): void
    {
        $admin = User::withoutGlobalScopes()->firstOrNew(['email' => $email, 'tenant_id' => null]);
        $admin->forceFill([
            'name' => $name,
            'is_super_admin' => true,
            'status' => 'active',
            'email_verified_at' => now(),
        ]);

        if ($syncExisting || ! $admin->exists) {
            $admin->password = Hash::make($password);
        }

        $admin->save();
        $admin->assignRole('super-admin');
    }
}
