<?php

namespace App\Modules\WhatsApp\Services;

use App\Models\WhatsappPhoneNumber;
use App\Support\Services\BaseService;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;

/**
 * Tenant-facing send seam. Resolves the right provider for a phone number's WABA
 * and shapes Cloud API message payloads. Returns Meta's raw result (the wamid
 * lives at data.messages[0].id). Persisting Message/Conversation rows is Phase 8.
 */
class WhatsAppMessageService extends BaseService
{
    public function __construct(private readonly WhatsAppProviderFactory $factory) {}

    public function sendText(WhatsappPhoneNumber $phone, string $to, string $body, bool $previewUrl = false): array
    {
        return $this->provider($phone)->sendMessage($phone->phone_number_id, $to, [
            'type' => 'text',
            'text' => ['preview_url' => $previewUrl, 'body' => $body],
        ]);
    }

    /**
     * Send an interactive message with up to 3 quick-reply buttons. Falls back
     * to a plain text message when no valid button is given. WhatsApp limits:
     * body ≤1024 chars, 3 buttons, each title ≤20 chars.
     *
     * @param  array<int,string>  $buttons
     */
    public function sendButtons(WhatsappPhoneNumber $phone, string $to, string $body, array $buttons): array
    {
        $rows = [];
        foreach (array_values($buttons) as $i => $title) {
            $title = trim((string) $title);
            if ($title === '' || count($rows) >= 3) {
                continue;
            }
            $rows[] = ['type' => 'reply', 'reply' => ['id' => 'btn_' . $i, 'title' => mb_substr($title, 0, 20)]];
        }

        if ($rows === []) {
            return $this->sendText($phone, $to, $body);
        }

        return $this->provider($phone)->sendMessage($phone->phone_number_id, $to, [
            'type' => 'interactive',
            'interactive' => [
                'type' => 'button',
                'body' => ['text' => mb_substr($body, 0, 1024)],
                'action' => ['buttons' => $rows],
            ],
        ]);
    }

    /**
     * @param  array  $components  Cloud API template components (body/header/button params)
     */
    public function sendTemplate(WhatsappPhoneNumber $phone, string $to, string $templateName, string $language, array $components = []): array
    {
        $template = [
            'name' => $templateName,
            'language' => ['code' => $language],
        ];

        if ($components !== []) {
            $template['components'] = $components;
        }

        return $this->provider($phone)->sendTemplate($phone->phone_number_id, $to, $template);
    }

    public function sendMedia(WhatsappPhoneNumber $phone, string $to, string $mediaType, string $filePath, string $mime, ?string $caption = null, ?string $fileName = null): array
    {
        $provider = $this->provider($phone);
        $uploadResult = $provider->uploadMedia($phone->phone_number_id, $filePath, $mime);
        $mediaId = $uploadResult['id'] ?? null;

        if (! $mediaId) {
            throw new \RuntimeException('Media upload failed — no media ID returned.');
        }

        $mediaPayload = ['id' => $mediaId];
        if ($caption) {
            $mediaPayload['caption'] = $caption;
        }
        if ($mediaType === 'document' && $fileName) {
            $mediaPayload['filename'] = $fileName;
        }

        return $provider->sendMessage($phone->phone_number_id, $to, [
            'type' => $mediaType,
            $mediaType => $mediaPayload,
        ]);
    }

    /**
     * Send media (image/video/document) given a URL. The file is uploaded to
     * Meta first (so it is sent by media id, which is far more reliable than
     * asking Meta to fetch an arbitrary link). Our own uploads are read straight
     * off the public disk; external URLs are downloaded. A caption is attached.
     */
    public function sendMediaFromUrl(WhatsappPhoneNumber $phone, string $to, string $mediaType, string $url, ?string $caption = null): array
    {
        [$path, $mime, $isTemp, $name] = $this->resolveMediaFile($url);
        try {
            return $this->sendMedia($phone, $to, $mediaType, $path, $mime, $caption, $name);
        } finally {
            if ($isTemp) {
                @unlink($path);
            }
        }
    }

    /**
     * Resolve a media URL to a local file path + mime. Returns
     * [path, mime, isTemp, fileName]. Our own `/media/...` uploads are read from
     * the public disk; anything else is downloaded to a temp file.
     */
    private function resolveMediaFile(string $url): array
    {
        $marker = '/media/';
        $pos = strpos($url, $marker);
        if ($pos !== false) {
            $rel = substr($url, $pos + strlen($marker));
            $rel = urldecode((string) (parse_url($rel, PHP_URL_PATH) ?: $rel));
            if ($rel !== '' && Storage::disk('public')->exists($rel)) {
                $mime = Storage::disk('public')->mimeType($rel) ?: $this->guessMime($rel);
                return [Storage::disk('public')->path($rel), $mime, false, basename($rel)];
            }
        }

        $resp = Http::timeout(30)->get($url);
        if (! $resp->successful()) {
            throw new \RuntimeException("Could not download the media (HTTP {$resp->status()}).");
        }
        $mime = $resp->header('Content-Type') ?: $this->guessMime($url);
        // Content-Type can include charset; keep just the media type.
        $mime = trim(explode(';', $mime)[0]);
        $tmp = tempnam(sys_get_temp_dir(), 'wamedia_');
        file_put_contents($tmp, $resp->body());
        $name = basename((string) (parse_url($url, PHP_URL_PATH) ?: 'file')) ?: 'file';

        return [$tmp, $mime, true, $name];
    }

    /** Best-effort mime from a file name/URL extension. */
    private function guessMime(string $name): string
    {
        return match (strtolower(pathinfo(parse_url($name, PHP_URL_PATH) ?: $name, PATHINFO_EXTENSION))) {
            'jpg', 'jpeg' => 'image/jpeg',
            'png' => 'image/png',
            'webp' => 'image/webp',
            'gif' => 'image/gif',
            'mp4' => 'video/mp4',
            '3gp', '3gpp' => 'video/3gpp',
            'pdf' => 'application/pdf',
            'doc' => 'application/msword',
            'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            default => 'application/octet-stream',
        };
    }

    /**
     * Send a pinned location (lat/lng, with an optional place name + address).
     * WhatsApp renders it as a map card the customer can open / get directions to.
     */
    public function sendLocation(WhatsappPhoneNumber $phone, string $to, float $latitude, float $longitude, ?string $name = null, ?string $address = null): array
    {
        $location = ['latitude' => $latitude, 'longitude' => $longitude];
        if ($name !== null && trim($name) !== '') {
            $location['name'] = $name;
        }
        if ($address !== null && trim($address) !== '') {
            $location['address'] = $address;
        }

        return $this->provider($phone)->sendMessage($phone->phone_number_id, $to, [
            'type' => 'location',
            'location' => $location,
        ]);
    }

    /** Upload a local file to Meta and return its media id (for template headers). */
    public function uploadMediaFile(WhatsappPhoneNumber $phone, string $path, string $mime): ?string
    {
        $result = $this->provider($phone)->uploadMedia($phone->phone_number_id, $path, $mime);

        return $result['id'] ?? null;
    }

    /** Download media bytes by Meta media id. Returns ['content','mime_type',...]. */
    public function downloadMedia(WhatsappPhoneNumber $phone, string $mediaId): array
    {
        return $this->provider($phone)->downloadMedia($mediaId);
    }

    /** Convenience: extract the wamid from a send result, or null. */
    public function wamid(array $result): ?string
    {
        return $result['messages'][0]['id'] ?? null;
    }

    private function provider(WhatsappPhoneNumber $phone)
    {
        $waba = $phone->businessAccount()->firstOrFail();

        return $this->factory->for($waba);
    }
}
