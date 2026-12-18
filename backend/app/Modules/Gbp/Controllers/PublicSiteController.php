<?php

namespace App\Modules\Gbp\Controllers;

use App\Http\Controllers\Controller;
use App\Models\BusinessSite;
use App\Models\Contact;
use App\Models\User;
use App\Modules\Gbp\Services\BusinessSiteRenderer;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;

/**
 * Serves a generated business microsite at /site/{slug} to the public — no auth,
 * no tenant scope. Renders from the frozen snapshot stored on the BusinessSite.
 * The "Get a Free Audit" lead form posts to /site/{slug}/lead and the enquiry is
 * emailed to the business's own owner email (and saved as a website lead).
 */
class PublicSiteController extends Controller
{
    public function show(string $slug, BusinessSiteRenderer $renderer): Response
    {
        $site = $this->findPublished($slug);

        if (! $site) {
            return response(
                '<!doctype html><meta charset="utf-8"><title>Not found</title>'
                . '<body style="font-family:system-ui;text-align:center;padding:80px 20px;color:#334">'
                . '<h1 style="font-size:48px;margin:0">404</h1><p>This site is not published.</p>'
                . '<p><a href="https://eydia.in" style="color:#4c57d8">Eydia.ai</a></p></body>',
                404
            )->header('Content-Type', 'text/html; charset=UTF-8');
        }

        return response($renderer->render($site->data ?? [], $site->slug), 200)
            ->header('Content-Type', 'text/html; charset=UTF-8')
            ->header('Cache-Control', 'public, max-age=300');
    }

    /**
     * Public lead capture from the microsite's "Get a Free Audit" form. Emails
     * the enquiry to the business owner and records it as a website lead. Never
     * leaks whether the email actually went out — always returns a friendly OK
     * when the input is valid, so a mail-config problem can't break the page.
     */
    public function lead(string $slug, Request $request): JsonResponse
    {
        $site = $this->findPublished($slug);

        if (! $site) {
            return response()->json(['ok' => false, 'message' => 'Site not found.'], 404);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'phone' => ['required', 'string', 'max:40'],
            'email' => ['nullable', 'email', 'max:160'],
            'service' => ['nullable', 'string', 'max:160'],
            'message' => ['nullable', 'string', 'max:2000'],
            // Honeypot: real users leave it empty; bots fill every field.
            'website' => ['nullable', 'size:0'],
        ]);

        $name = trim($data['name']);
        $phone = trim($data['phone']);
        $email = trim((string) ($data['email'] ?? ''));
        $service = trim((string) ($data['service'] ?? ''));
        $note = trim((string) ($data['message'] ?? ''));

        $tenantId = (int) $site->tenant_id;
        $snapshot = is_array($site->data) ? $site->data : [];
        $businessName = (string) ($snapshot['name'] ?? $site->title ?? 'your business');
        $to = $this->ownerEmail($snapshot, $tenantId);

        $this->emailOwner($to, $businessName, $site->slug, $name, $phone, $email, $service, $note);
        $this->saveLead($tenantId, $name, $phone, $email, $service, $note);

        return response()->json([
            'ok' => true,
            'message' => 'Thank you! We have received your request and will contact you shortly.',
        ]);
    }

    private function findPublished(string $slug): ?BusinessSite
    {
        return BusinessSite::withoutGlobalScopes()
            ->where('slug', $slug)
            ->where('status', 'published')
            ->first();
    }

    /** Where enquiries go: the frozen snapshot email, else the tenant's owner user. */
    private function ownerEmail(array $snapshot, int $tenantId): string
    {
        $email = trim((string) ($snapshot['lead_email'] ?? ''));
        if ($email !== '') {
            return $email;
        }

        if ($tenantId <= 0) {
            return '';
        }

        return (string) (User::withoutGlobalScopes()
            ->where('tenant_id', $tenantId)
            ->orderBy('id')
            ->value('email') ?? '');
    }

    private function emailOwner(
        string $to,
        string $businessName,
        string $slug,
        string $name,
        string $phone,
        string $email,
        string $service,
        string $note
    ): void {
        if ($to === '') {
            return;
        }

        $lines = [
            "New website enquiry for {$businessName}",
            str_repeat('-', 40),
            "Name:    {$name}",
            "Phone:   {$phone}",
        ];
        if ($email !== '') {
            $lines[] = "Email:   {$email}";
        }
        if ($service !== '') {
            $lines[] = "Service: {$service}";
        }
        if ($note !== '') {
            $lines[] = '';
            $lines[] = 'Message:';
            $lines[] = $note;
        }
        $lines[] = '';
        $lines[] = 'Source: your Eydia.ai business website (/site/' . $slug . ')';
        $body = implode("\n", $lines);

        try {
            Mail::raw($body, function ($mail) use ($to, $businessName, $email, $name) {
                $mail->to($to)->subject('New enquiry from your website — ' . $businessName);
                if ($email !== '') {
                    $mail->replyTo($email, $name ?: null);
                }
            });
        } catch (\Throwable $e) {
            // Best-effort: a mail-config issue must never break the public page.
            Log::warning('Website lead email failed: ' . $e->getMessage());
        }
    }

    private function saveLead(
        int $tenantId,
        string $name,
        string $phone,
        string $email,
        string $service,
        string $note
    ): void {
        if ($tenantId <= 0) {
            return;
        }

        $waId = preg_replace('/\D+/', '', $phone);
        if ($waId === '') {
            return;
        }

        $meta = ['website_lead' => array_filter([
            'service' => $service !== '' ? $service : null,
            'message' => $note !== '' ? $note : null,
            'at' => now()->toIso8601String(),
        ])];

        try {
            $existing = Contact::withoutGlobalScopes()
                ->where('tenant_id', $tenantId)
                ->where('wa_id', $waId)
                ->first();

            if ($existing) {
                $existing->forceFill([
                    'name' => $existing->name ?: $name,
                    'email' => $existing->email ?: ($email ?: null),
                    'last_interaction_at' => now(),
                    'meta' => array_merge((array) $existing->meta, $meta),
                ])->save();

                return;
            }

            $contact = new Contact;
            $contact->forceFill([
                'tenant_id' => $tenantId,
                'wa_id' => $waId,
                'phone' => $phone,
                'name' => $name,
                'email' => $email !== '' ? $email : null,
                'source' => 'website',
                'last_interaction_at' => now(),
                'meta' => $meta,
            ])->save();
        } catch (\Throwable $e) {
            // Best-effort: never let a DB hiccup break the public form.
            Log::warning('Website lead save failed: ' . $e->getMessage());
        }
    }
}
