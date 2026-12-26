<?php

namespace Database\Seeders;

use App\Models\User;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\Hash;

/**
 * Bootstraps a single platform super admin (tenant_id null). Credentials come
 * from env so no secret is committed; falls back to a documented default in
 * local only.
 *
 * Password behaviour: when SUPER_ADMIN_PASSWORD is set, it is synced on EVERY
 * run — so changing .env and re-running the seeder resets the password. When it
 * is not set, the local default is only applied on first creation (an existing
 * account's password is never clobbered with the default).
 */
class SuperAdminSeeder extends Seeder
{
    public function run(): void
    {
        $email = env('SUPER_ADMIN_EMAIL', 'admin@example.com');
        $password = (string) env('SUPER_ADMIN_PASSWORD', '');

        // Defence in depth: a weak/blank super-admin password must NEVER create a
        // usable login in production (this is a public repo, so the documented
        // defaults are known to everyone). Fail loudly so the operator sets a
        // strong SUPER_ADMIN_PASSWORD in .env before seeding.
        $weak = in_array(mb_strtolower(trim($password)), ['', 'password', 'secret', 'changeme', 'admin', 'admin123'], true);
        if (app()->environment('production') && $weak) {
            throw new \RuntimeException(
                'Refusing to seed the super admin: set SUPER_ADMIN_PASSWORD in .env to a strong, unique value before seeding in production.'
            );
        }

        $admin = User::withoutGlobalScopes()->firstOrNew(['email' => $email, 'tenant_id' => null]);
        $admin->forceFill([
            'name' => env('SUPER_ADMIN_NAME', 'Super Admin'),
            'is_super_admin' => true,
            'status' => 'active',
            'email_verified_at' => now(),
        ]);

        if ($password !== '') {
            $admin->password = Hash::make($password); // explicit env value → always sync
        } elseif (!$admin->exists) {
            $admin->password = Hash::make('password'); // local-only convenience; production is blocked above
        }

        $admin->save();
        $admin->assignRole('super-admin');
    }
}
