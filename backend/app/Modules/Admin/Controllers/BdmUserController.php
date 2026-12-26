<?php

namespace App\Modules\Admin\Controllers;

use App\Http\Controllers\Controller;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * Super-admin management of platform BDM logins. A BDM is a tenant-less user
 * (tenant_id null) with is_bdm = true who signs in with email + password and
 * works the platform marketing-lead desk.
 */
class BdmUserController extends Controller
{
    public function index(): JsonResponse
    {
        $bdms = User::query()
            ->where('is_bdm', true)
            ->orderBy('name')
            ->get();

        return $this->ok([
            'bdms' => $bdms->map(fn (User $u) => $this->bdmArray($u))->all(),
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:255'],
            'email' => ['required', 'email', 'max:255', Rule::unique('users', 'email')->whereNull('deleted_at')],
            'password' => ['required', 'string', 'min:8'],
            'phone' => ['nullable', 'string', 'max:32'],
        ]);

        $user = new User([
            'tenant_id' => null,
            'name' => $data['name'],
            'email' => $data['email'],
            'phone' => $data['phone'] ?? null,
            'status' => 'active',
        ]);
        $user->password = $data['password']; // hashed via cast
        $user->is_bdm = true;                // not mass-assignable (privileged flag)
        $user->save();

        return $this->ok(['bdm' => $this->bdmArray($user)], 201);
    }

    public function update(Request $request, string $uuid): JsonResponse
    {
        $user = User::where('uuid', $uuid)->where('is_bdm', true)->firstOrFail();

        $data = $request->validate([
            'name' => ['sometimes', 'string', 'max:255'],
            'email' => ['sometimes', 'email', 'max:255', Rule::unique('users', 'email')->ignore($user->id)->whereNull('deleted_at')],
            'phone' => ['sometimes', 'nullable', 'string', 'max:32'],
            'status' => ['sometimes', Rule::in(['active', 'disabled'])],
            'password' => ['sometimes', 'nullable', 'string', 'min:8'],
        ]);

        if (! empty($data['password'])) {
            $user->password = $data['password'];
        }
        unset($data['password']);

        $user->fill($data)->save();

        return $this->ok(['bdm' => $this->bdmArray($user->fresh())]);
    }

    public function destroy(string $uuid): JsonResponse
    {
        $user = User::where('uuid', $uuid)->where('is_bdm', true)->firstOrFail();
        $user->delete();

        return $this->ok(['message' => 'BDM removed.']);
    }

    private function bdmArray(User $u): array
    {
        return [
            'id' => $u->uuid,
            'name' => $u->name,
            'email' => $u->email,
            'phone' => $u->phone,
            'status' => $u->status,
            'last_login_at' => $u->last_login_at?->toIso8601String(),
            'created_at' => $u->created_at?->toIso8601String(),
        ];
    }
}
