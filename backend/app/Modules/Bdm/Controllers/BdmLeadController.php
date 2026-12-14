<?php

namespace App\Modules\Bdm\Controllers;

use App\Http\Controllers\Controller;
use App\Models\PlatformLead;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * Platform BDM lead desk. Lists ALL marketing signups (Home / GBP / WhatsApp)
 * so any BDM can call a prospect and record the outcome. Not tenant-scoped —
 * PlatformLead carries no BelongsToTenant, and the route sits behind the `bdm`
 * middleware (BDM or super admin only).
 */
class BdmLeadController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        // Newest leads always on top (created_at desc, id desc as a stable tiebreak).
        $query = PlatformLead::query()->orderByDesc('created_at')->orderByDesc('id');

        if ($source = $request->query('source')) {
            $query->where('source', strtoupper($source));
        }
        if ($status = $request->query('status')) {
            $query->where('status', strtoupper($status));
        }
        if ($search = $request->query('search')) {
            $like = '%' . $this->escapeLike($search) . '%';
            $query->where(fn ($q) => $q
                ->where('name', 'like', $like)
                ->orWhere('phone', 'like', $like)
                ->orWhere('email', 'like', $like));
        }

        $leads = $query->limit(500)->get();

        // Header-card breakdown over the whole desk (not just the filtered view).
        $all = PlatformLead::query()->get(['source', 'status']);
        $byStatus = [];
        foreach (PlatformLead::STATUSES as $s) {
            $byStatus[$s] = $all->where('status', $s)->count();
        }
        $bySource = [];
        foreach (PlatformLead::SOURCES as $s) {
            $bySource[$s] = $all->where('source', $s)->count();
        }

        return $this->ok([
            'leads' => $leads->map(fn (PlatformLead $l) => $this->leadArray($l))->all(),
            'sources' => PlatformLead::SOURCES,
            'statuses' => PlatformLead::STATUSES,
            'stats' => [
                'total' => $all->count(),
                'by_status' => $byStatus,
                'by_source' => $bySource,
                'converted' => $all->where('status', 'CONVERTED')->count(),
                'new' => $all->where('status', 'NEW')->count(),
            ],
        ]);
    }

    /** Update a lead's status and/or notes. Stamps the acting BDM. */
    public function update(Request $request, string $uuid): JsonResponse
    {
        $lead = PlatformLead::where('uuid', $uuid)->firstOrFail();

        $data = $request->validate([
            'status' => ['sometimes', Rule::in(PlatformLead::STATUSES)],
            'notes' => ['sometimes', 'nullable', 'string', 'max:5000'],
            'name' => ['sometimes', 'nullable', 'string', 'max:255'],
            'email' => ['sometimes', 'nullable', 'email', 'max:255'],
            // Next scheduled follow-up date & time (ISO-8601). null clears it.
            'follow_up_at' => ['sometimes', 'nullable', 'date'],
        ]);

        if (array_key_exists('status', $data)) {
            // Any forward move counts as having worked the lead.
            if (in_array($data['status'], ['CONTACTED', 'FOLLOW_UP', 'INTERESTED', 'CONVERTED', 'LOST'], true)
                && $lead->last_contacted_at === null) {
                $data['last_contacted_at'] = now();
            }
        }

        $data['assigned_bdm_id'] = $request->user()->id;

        $lead->update($data);

        return $this->ok(['lead' => $this->leadArray($lead->fresh())]);
    }

    /** Record that the BDM just called this lead (sets status + timestamp). */
    public function markContacted(Request $request, string $uuid): JsonResponse
    {
        $lead = PlatformLead::where('uuid', $uuid)->firstOrFail();

        $lead->update([
            'status' => $lead->status === 'NEW' ? 'CONTACTED' : $lead->status,
            'last_contacted_at' => now(),
            'assigned_bdm_id' => $request->user()->id,
        ]);

        return $this->ok(['lead' => $this->leadArray($lead->fresh())]);
    }

    private function leadArray(PlatformLead $l): array
    {
        return [
            'id' => $l->uuid,
            'name' => $l->name,
            'phone' => $l->phone,
            'email' => $l->email,
            'source' => $l->source,
            'status' => $l->status,
            'notes' => $l->notes,
            'last_contacted_at' => $l->last_contacted_at?->toIso8601String(),
            'follow_up_at' => $l->follow_up_at?->toIso8601String(),
            'created_at' => $l->created_at?->toIso8601String(),
        ];
    }
}
