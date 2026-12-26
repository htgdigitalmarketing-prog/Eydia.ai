<?php

namespace App\Modules\Admin\Controllers;

use App\Http\Controllers\Controller;
use App\Models\Client;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** Super-admin CRUD for the public "Our Clients" list. */
class ClientController extends Controller
{
    public function index(): JsonResponse
    {
        return $this->ok([
            'clients' => Client::orderBy('sort_order')->orderBy('id')->get()->map(fn (Client $c) => $this->arr($c)),
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $client = Client::create($this->validated($request));

        return $this->ok(['client' => $this->arr($client)], 201);
    }

    public function update(Request $request, string $uuid): JsonResponse
    {
        $client = Client::where('uuid', $uuid)->firstOrFail();
        $client->update($this->validated($request, partial: true));

        return $this->ok(['client' => $this->arr($client->fresh())]);
    }

    public function destroy(string $uuid): JsonResponse
    {
        Client::where('uuid', $uuid)->firstOrFail()->delete();

        return $this->ok(['message' => 'Client removed.']);
    }

    /** Upload a client logo image and return its public URL (for the logo field). */
    public function uploadLogo(Request $request): JsonResponse
    {
        $request->validate([
            // `image` rule rejects SVG, so allow logo formats via mimes instead.
            'file' => ['required', 'file', 'mimes:jpg,jpeg,png,webp,gif,svg', 'max:4096'],
        ]);

        $path = $request->file('file')->store('clients/' . now()->format('Y/m'), 'public');

        return $this->ok(['url' => url('media/' . $path), 'path' => $path]);
    }

    private function validated(Request $request, bool $partial = false): array
    {
        // On update (partial) a Hide/Show toggle sends only is_active, so name must
        // not be required — "sometimes" validates it only when it is actually sent.
        $req = $partial ? 'sometimes' : 'required';

        return $request->validate([
            'name' => [$req, 'string', 'max:160'],
            'logo_url' => ['nullable', 'string', 'max:1000'],
            'website' => ['nullable', 'string', 'max:500'],
            'sort_order' => ['nullable', 'integer', 'min:0'],
            'is_active' => ['sometimes', 'boolean'],
        ]);
    }

    private function arr(Client $c): array
    {
        return [
            'id' => $c->uuid,
            'name' => $c->name,
            'logo_url' => $c->logo_url,
            'website' => $c->website,
            'sort_order' => $c->sort_order,
            'is_active' => $c->is_active,
        ];
    }
}
