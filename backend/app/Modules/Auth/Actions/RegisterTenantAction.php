<?php

namespace App\Modules\Auth\Actions;

use App\Models\LeadStatus;
use App\Models\PlatformLead;
use App\Models\Tenant;
use App\Models\User;
use App\Models\Wallet;
use App\Modules\Auth\DTOs\RegisterData;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Provisions a brand-new tenant on self-signup. Everything happens in one DB
 * transaction so a half-created tenant can never exist.
 *
 * Runs with NO authenticated user, so tenant-owned models receive their
 * tenant_id explicitly (the BelongsToTenant force-fill only applies when a
 * tenant user is in context).
 */
class RegisterTenantAction
{
    /** Default pipeline seeded for every new tenant. */
    private const DEFAULT_LEAD_STATUSES = [
        ['name' => 'New', 'color' => '#3b82f6', 'is_default' => true],
        ['name' => 'Contacted', 'color' => '#8b5cf6'],
        ['name' => 'Qualified', 'color' => '#f59e0b'],
        ['name' => 'Won', 'color' => '#22c55e', 'is_won' => true],
        ['name' => 'Lost', 'color' => '#ef4444', 'is_lost' => true],
    ];

    public function execute(RegisterData $data): User
    {
        return DB::transaction(function () use ($data) {
            $tenant = Tenant::create([
                'name' => $data->companyName,
                'slug' => $this->uniqueSlug($data->companyName),
                'company_name' => $data->companyName,
                'email' => $data->email,
                'phone' => $data->phone,
                'status' => 'active',
            ]);

            $user = new User([
                'tenant_id' => $tenant->id,
                'name' => $data->name,
                'email' => $data->email,
                'phone' => $data->phone,
                'status' => 'active',
            ]);
            $user->password = $data->password; // hashed via cast
            $user->save();

            // Provision the remaining records AS the new owner, so BelongsToTenant
            // stamps them with THIS tenant — never an ambient/previous auth context.
            auth('api')->setUser($user);

            $user->assignRole('tenant-owner');

            Wallet::create(['tenant_id' => $tenant->id, 'currency' => 'INR', 'balance_minor' => 0]);

            // No subscription is created: the workspace stays locked until the
            // owner buys a plan or a super admin assigns one.
            $this->seedLeadStatuses($tenant->id);

            // Record a platform-level marketing lead so a BDM can follow up. Only
            // when this signup came through a marketing page (source set) — admin-
            // created companies (null source) are not sales leads.
            if ($data->source !== null) {
                PlatformLead::create([
                    'name' => $data->name,
                    'phone' => $data->phone,
                    'email' => $data->email,
                    'source' => PlatformLead::normalizeSource($data->source),
                    'status' => 'NEW',
                    'tenant_id' => $tenant->id,
                    'user_id' => $user->id,
                ]);
            }

            return $user;
        });
    }

    private function uniqueSlug(string $name): string
    {
        $base = Str::slug($name) ?: 'tenant';
        $slug = $base;
        // Include soft-deleted tenants: the slug's UNIQUE index still covers a
        // trashed row, so a default name like "My Workspace" (slug "my-workspace")
        // whose earlier tenant was deleted would otherwise collide on insert.
        while (Tenant::withTrashed()->where('slug', $slug)->exists()) {
            $slug = $base . '-' . Str::lower(Str::random(6));
        }

        return $slug;
    }

    private function seedLeadStatuses(int $tenantId): void
    {
        foreach (self::DEFAULT_LEAD_STATUSES as $i => $status) {
            LeadStatus::create(array_merge($status, [
                'tenant_id' => $tenantId,
                'sort_order' => $i + 1,
            ]));
        }
    }
}
