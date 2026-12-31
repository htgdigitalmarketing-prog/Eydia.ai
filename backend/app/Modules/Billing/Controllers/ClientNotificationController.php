<?php

namespace App\Modules\Billing\Controllers;

use App\Http\Controllers\Controller;
use App\Models\SubscriptionNotification;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * A client's OWN subscription notifications. SubscriptionNotification is not
 * globally tenant-scoped (the super admin reads across tenants), so every query
 * here filters by audience='client' AND the authenticated tenant_id — strict
 * client-level isolation.
 */
class ClientNotificationController extends Controller
{
    private function scope(Request $request)
    {
        $tenantId = $request->user()?->tenant_id;

        return SubscriptionNotification::query()
            ->where('audience', 'client')
            ->where('tenant_id', $tenantId);
    }

    public function index(Request $request): JsonResponse
    {
        $items = $this->scope($request)->latest('id')->limit(50)->get();

        return $this->ok([
            'notifications' => $items->map(fn (SubscriptionNotification $n) => $this->toArray($n))->all(),
            'unread' => $this->scope($request)->whereNull('read_at')->count(),
        ]);
    }

    public function unreadCount(Request $request): JsonResponse
    {
        return $this->ok(['unread' => $this->scope($request)->whereNull('read_at')->count()]);
    }

    public function markRead(Request $request, string $uuid): JsonResponse
    {
        $n = $this->scope($request)->where('uuid', $uuid)->firstOrFail();
        $n->forceFill(['read_at' => now()])->save();

        return $this->ok(['message' => 'Marked read.']);
    }

    public function readAll(Request $request): JsonResponse
    {
        $this->scope($request)->whereNull('read_at')->update(['read_at' => now()]);

        return $this->ok(['message' => 'All marked read.']);
    }

    private function toArray(SubscriptionNotification $n): array
    {
        return [
            'id' => $n->uuid,
            'event' => $n->event,
            'title' => $n->title,
            'body' => $n->body,
            'data' => $n->data,
            'read' => $n->read_at !== null,
            'created_at' => $n->created_at?->toIso8601String(),
        ];
    }
}
