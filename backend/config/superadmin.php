<?php

/*
|--------------------------------------------------------------------------
| Super Admin bootstrap credentials
|--------------------------------------------------------------------------
|
| Read by SuperAdminSeeder. These MUST be read via config() (not env()) so
| they keep working when the deploy hook has cached the config: a cached-config
| process never loads .env, so env() would return null inside the seeder. When
| `config:cache` runs it bakes these values from .env into the cache, so
| config('superadmin.*') is correct whether or not config is cached.
|
*/

return [
    'name' => env('SUPER_ADMIN_NAME', 'Super Admin'),
    'email' => env('SUPER_ADMIN_EMAIL'),
    'password' => env('SUPER_ADMIN_PASSWORD'),
];
