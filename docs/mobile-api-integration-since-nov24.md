# Eydia.ai — Mobile App Integration Guide
### New / updated features since 24 November 2026 and their APIs

> **For:** Android + iOS app team
> **Base URL (production):** `https://api.eydia.in/api/v1`
> **Auth:** every endpoint below (except the public ones) needs the header
> `Authorization: Bearer <JWT>` — the same token your app already gets from `POST /auth/login`.
> **Content type:** `application/json` unless the row says *multipart* (file upload).

---

## 0. Important: do you need any NEW backend APIs? — No.

Every feature shipped to the web app after 24 Nov is already a normal REST
endpoint mounted under the standard authenticated group
(`auth:api` = JWT + `tenant`). Your mobile app logs in the same way and calls
the same URLs — **nothing new has to be built on the backend for the app to use
these features.** Plan/role gating is also already available:

**`GET /auth/me`** returns the current user with everything the app needs to
show/hide screens exactly like the web app does:

```jsonc
{
  "data": {
    "id": 1, "name": "...", "email": "...", "phone": "...",
    "is_super_admin": false,
    "is_bdm": false,
    "roles": ["owner"],
    "permissions": ["whatsapp.view", "conversations.reply", "gbp.view", ...],
    "plan_features": ["dash_whatsapp", "dash_gbp", "dash_leads", ...] // or null = all allowed
  }
}
```

Gating rules (same as web):
- `is_super_admin == true` **or** `plan_features == null` → show everything.
- otherwise a dashboard is visible only if its key is in `plan_features`:
  `dash_whatsapp`, `dash_gbp`, `dash_leads`.
- a menu item is visible only if its `perm` is in `permissions`.

The only thing the backend does **not** have yet, and that a mobile app usually
wants, is **push notifications** (device-token registration + push on new
WhatsApp message / new lead / new review). That is optional and is described in
section 11.

---

## 1. Auth & session (updated for mobile)

| Feature | Method & path | Body | Returns |
|---|---|---|---|
| Login | `POST /auth/login` | `{ email or phone, password }` | `{ token, user }` |
| Register | `POST /auth/register` | tenant + user fields, optional `source` | `{ token, user }` |
| **Stay logged in / refresh** | `POST /auth/refresh` | — (Bearer) | `{ token }` new JWT |
| **Native Google sign-in** | `POST /auth/google` | `{ id_token }` from Google SDK | `{ token, user }` |
| **OTP login** | `POST /auth/otp/request` → `POST /auth/otp/verify` | `{ phone }` then `{ phone, otp }` | `{ token, user }` |
| Current user | `GET /auth/me` | — | user payload (above) |
| Change password | `POST /auth/change-password` | `{ current_password, password, password_confirmation }` | ok |
| Logout | `POST /auth/logout` | — | ok |

> Since 26 Nov the JWT TTL is long and `/auth/refresh` issues a fresh token —
> implement silent refresh on 401 so the user stays logged in until they log out.

---

## 2. WhatsApp — Inbox & AI chatbot takeover  *(feature key: `dash_whatsapp`)*

**What changed:** owner‑takeover of the AI bot, send location, manual hot‑lead scan.

| Feature | Method & path | Body | Returns |
|---|---|---|---|
| List conversations | `GET /whatsapp/conversations` | `?search=&status=` | conversations[] |
| Messages in a chat | `GET /whatsapp/conversations/{uuid}/messages` | — | messages[] |
| Mark read | `POST /whatsapp/conversations/{uuid}/mark-read` | — | ok |
| Send text | `POST /whatsapp/conversations/{uuid}/send` | `{ text }` | message |
| Send media | `POST /whatsapp/conversations/{uuid}/send-media` *(multipart)* | `file`, `caption?` | message |
| **Send location** 🆕 | `POST /whatsapp/conversations/{uuid}/send-location` | `{ latitude, longitude, name?, address? }` | message |
| **Pause / resume AI bot** 🆕 | `POST /whatsapp/conversations/{uuid}/bot` | `{ action: "pause" \| "resume" }` | `{ bot_paused, bot_paused_until }` |
| Delete a message | `DELETE /whatsapp/conversations/{uuid}/messages/{message}` | — | ok |
| **Manual hot‑lead scan** 🆕 | `POST /whatsapp/hot-list/scan` | — | `{ scanned, hot }` |

**Owner‑takeover behaviour (already enforced by backend):** when the owner sends
any manual message the AI bot auto‑pauses for 15 minutes; it resumes on its own
after that. The conversation object now carries:

```jsonc
{ "bot_paused": true, "bot_paused_until": "2026-12-17T10:15:00+00:00" }
```

Show a toggle in the chat header: *"🤖 AI paused · Resume"* when `bot_paused`,
else *"🤖 AI on · Pause"*, calling the **bot** endpoint above.

---

## 3. WhatsApp — Account / numbers *(mostly unchanged, listed for completeness)*

| Feature | Method & path |
|---|---|
| Config / overview / health | `GET /whatsapp/config`, `/overview`, `/account-health` |
| Numbers & accounts | `GET /whatsapp/numbers`, `/accounts` |
| Refresh numbers | `POST /whatsapp/numbers/refresh` |
| Connect manual / embedded signup | `POST /whatsapp/connect-manual`, `/embedded-signup` |
| Sync / register / subscribe / test | `POST /whatsapp/numbers/{number}/sync` · `/register` · `/subscribe-app` · `/send-test` |
| Update token / delete number | `PUT /whatsapp/numbers/{number}/token` · `DELETE /whatsapp/numbers/{number}` |

---

## 4. WhatsApp — Bulk send  *(limit now follows the Meta messaging tier)*

| Feature | Method & path | Body |
|---|---|---|
| List / show bulk sends | `GET /whatsapp/bulk-sends`, `/bulk-sends/{uuid}` | — |
| Start bulk send | `POST /whatsapp/bulk-send` | `{ template, recipients[], ... }` |
| Upload header media | `POST /whatsapp/bulk-send/upload-header` *(multipart)* | `file` |
| Retry | `POST /whatsapp/bulk-sends/{uuid}/retry` | — |

> The per‑send cap is no longer a fixed 1,000 — it follows the account's real Meta
> messaging limit tier. Surface the real Meta error string the API returns on failure.

---

## 5. Chatbot — keyword rules with media + GBP lead flow

**What changed:** rules can now reply with image/video/document; media upload
helper; one‑click GBP lead‑capture flow.

| Feature | Method & path | Body |
|---|---|---|
| List bots / show | `GET /chatbot`, `GET /chatbot/{uuid}` | — |
| Create / update / delete bot | `POST /chatbot`, `PUT /chatbot/{uuid}`, `DELETE /chatbot/{uuid}` | bot fields |
| Toggle bot on/off | `POST /chatbot/{uuid}/toggle` | — |
| **Upload reply media** 🆕 | `POST /chatbot/upload-media` *(multipart)* | `file` (≤16 MB) → `{ url, path }` |
| Add rule | `POST /chatbot/{uuid}/rules` | rule (below) |
| Update / delete rule | `PUT /chatbot/{uuid}/rules/{rule}`, `DELETE /chatbot/{uuid}/rules/{rule}` | rule |
| **Lead‑flow status** 🆕 | `GET /chatbot/lead-flow` | — |
| **Install GBP lead flow** 🆕 | `POST /chatbot/lead-flow/install` | — |

**Rule body (new media fields in bold):**
```jsonc
{
  "keyword": "price",
  "match_type": "contains",          // exact | contains | starts_with | regex
  "response_type": "image",          // text | template | image | video | document
  "response_text": "...",            // for text
  "template_name": "...",            // for template
  "media_url": "https://.../x.jpg",  // REQUIRED when response_type is image/video/document
  "priority": 0,
  "is_active": true
}
```
Flow for a media rule: upload the file via `/chatbot/upload-media`, take the
returned `url`, then set it as `media_url` on the rule.

---

## 6. Contacts & Leads — temperature + hot queue  *(feature key: `dash_leads`)*

**What changed:** lead temperature (hot/warm/cold), a hot queue with SLA timers,
and the ability to remove a contact from the hot list.

| Feature | Method & path | Body |
|---|---|---|
| List contacts | `GET /contacts` | `?search=&tag=&temperature=` |
| Show contact | `GET /contacts/{uuid}` | — |
| Create / update / delete | `POST /contacts`, `PUT /contacts/{uuid}`, `DELETE /contacts/{uuid}` | contact fields |
| Import | `POST /contacts/import` *(multipart)* | `file` |
| **Remove from hot list** 🆕 | `POST /contacts/{uuid}/unhot` | — |
| Tags | `GET /tags`, `POST /tags`, `DELETE /tags/{uuid}` | — |
| Blacklist | `GET /blacklist`, `POST /blacklist`, `DELETE /blacklist/{uuid}` | — |

Contact objects now include a `temperature` field (`hot` / `warm` / `cold`) and
hot‑queue timing — render the hot queue sorted by SLA like the web app.

---

## 7. Google Business Profile  *(feature key: `dash_gbp`)*

**What changed:** connect/disconnect **individual locations** (slot model),
Switch Profile (keep‑only / hidden), Disconnect Google, microsite generator,
AI posts/photos with scheduling.

### Connection
| Feature | Method & path | Body |
|---|---|---|
| Start Google connect | `GET /gbp/connect` | — → auth URL |
| Connection status | `GET /gbp/connection` | — → `{ connected, last_synced_at, ... }` |
| **Disconnect Google** 🆕 | `DELETE /gbp/connection` | — |
| Sync from Google | `POST /gbp/sync` | — |

> Onboarding gate fix: once `connection.last_synced_at` is set, treat the profile
> as "synced" even if 0 locations came back — do not block the user on a sync popup.

### Locations & Switch Profile
| Feature | Method & path | Body |
|---|---|---|
| List locations | `GET /gbp/locations` | — |
| **Connect a location (uses 1 slot)** 🆕 | `POST /gbp/locations/{uuid}/connect` | — → `{ slot_no }` |
| **Disconnect a location** 🆕 | `POST /gbp/locations/{uuid}/disconnect` | — |
| **Keep only this location (Switch Profile)** 🆕 | `POST /gbp/locations/{uuid}/only` | — |
| Hide / show location | `POST /gbp/locations/{uuid}/hidden` | `{ hidden: true\|false }` |
| Delete location | `DELETE /gbp/locations/{uuid}` | — |

### Profile / reviews / insights
| Feature | Method & path | Body |
|---|---|---|
| Overview / profile / health | `GET /gbp/overview`, `/profile`, `/health` | — |
| Reviews | `GET /gbp/reviews` | — |
| Reply to review | `POST /gbp/reviews/{uuid}/reply` | `{ text }` |
| AI suggest reply | `POST /gbp/reviews/{uuid}/suggest` | — → `{ suggestion }` |
| Update profile | `PUT /gbp/profile` | profile fields |
| AI rewrite / auto setup | `POST /gbp/profile/ai-rewrite`, `/profile/auto-setup` | — |
| Insights + CSV export | `GET /gbp/insights`, `/insights/export` | — |
| Optimize | `POST /gbp/optimize` | — |
| Upload image | `POST /gbp/upload` *(multipart)* | `file` |

### Microsite / landing page generator 🆕
| Feature | Method & path |
|---|---|
| Site status | `GET /gbp/site` |
| **Generate landing page for active location** 🆕 | `POST /gbp/site/generate` |

> The generator now auto‑builds a full landing page from the active location —
> services, hours, click‑to‑call, WhatsApp CTA and an embedded Google map.

### AI posts & photos (AI Studio for GBP) 🆕
| Feature | Method & path | Body |
|---|---|---|
| List / generate posts | `GET /gbp/posts`, `POST /gbp/posts/generate` (AI caption) | `{ topic? }` |
| **AI content plan (batch + schedule)** 🆕 | `POST /gbp/posts/auto-plan` | `{ count?, ... }` |
| Create / update post | `POST /gbp/posts`, `PUT /gbp/posts/{uuid}` | post fields (supports `scheduled_at`) |
| Publish / delete post | `POST /gbp/posts/{uuid}/publish`, `DELETE /gbp/posts/{uuid}` | — |
| Photos list / caption / create | `GET /gbp/photos`, `POST /gbp/photos/caption`, `POST /gbp/photos` | — |
| Publish / delete photo | `POST /gbp/photos/{uuid}/publish`, `DELETE /gbp/photos/{uuid}` | — |

### GBP automation (auto‑reply to reviews)
| Feature | Method & path | Body |
|---|---|---|
| Show / update automation | `GET /gbp/automation`, `PUT /gbp/automation` | `{ enabled, ... }` |
| Run now | `POST /gbp/automation/run` | — |

---

## 8. AI Studio (AiMedia) — real AI images + "suggest for my business" 🆕

| Feature | Method & path | Body | Returns |
|---|---|---|---|
| List generated media | `GET /ai-media` | — | media[] |
| **Generate image** | `POST /ai-media` *(multipart)* | `prompt` (≤1000), optional `image` reference | media item |
| **Suggest creative for my business** 🆕 | `POST /ai-media/suggest` | `{ theme? }` | `{ caption, image_prompt }` |
| Delete | `DELETE /ai-media/{uuid}` | — | ok |

> Generation costs AI credits; a `402` with `code: "credits_insufficient"` means
> the tenant is out of credits (see section 9). Images now render even with no
> provider key (locally‑composed branded graphic fallback).

---

## 9. Billing, credits & buy‑more‑locations

**What changed:** product‑scoped plans, cycle‑based pricing + a quote endpoint,
credit wallet & packs, and a Razorpay **buy‑extra‑locations** add‑on. Billing
receipts now show the **real duration** (e.g. "6 months", "1 year").

### Plans & checkout
| Feature | Method & path | Body |
|---|---|---|
| Billing overview | `GET /billing` | — |
| **Plans (product‑scoped)** | `GET /billing/plans` | `?product=gbp\|whatsapp` |
| **Price quote (cycle aware)** 🆕 | `POST /billing/quote` | `{ plan_id, cycle }` → `{ subtotal, tax, total, months }` |
| Wallet | `GET /billing/wallet` | — |
| **Invoices (fixed duration label)** | `GET /billing/invoices` | — |
| Subscribe / order / verify | `POST /billing/subscribe`, `/order`, `/verify` | plan + cycle + Razorpay fields |
| Auto‑subscription | `POST /billing/subscribe-auto`, `/verify-subscription` | — |

> Invoice/receipt objects now include `billing_months` and a correct
> `billing_period` label. If you render receipts in‑app, prefer the period span
> (`period_start`→`period_end`) or `billing_months` to show the true duration —
> don't hardcode "1 month / monthly".

### Credits
| Feature | Method & path | Body |
|---|---|---|
| Credit balance | `GET /billing/credits` | — |
| Credit packs | `GET /billing/credits/packs` | — |
| Buy pack / confirm | `POST /billing/credits/packs/{uuid}/order`, `/credits/packs/confirm` | Razorpay fields |

### Buy extra GBP locations 🆕
| Feature | Method & path | Body | Returns |
|---|---|---|---|
| Add‑on info | `GET /billing/locations/addon` | — | `{ configured, price, gst_rate, limit, used, connected }` |
| Create order | `POST /billing/locations/addon/order` | `{ quantity }` | `{ order_id, amount, key_id, ... }` |
| Confirm payment | `POST /billing/locations/addon/confirm` | `{ razorpay_order_id, razorpay_payment_id, razorpay_signature }` | `{ message, limit, added }` |

---

## 10. Platform BDM lead desk 🆕  *(only for `is_bdm` users)*

Marketing‑lead desk for business‑development users. Show this only when
`/auth/me` returns `is_bdm: true`.

| Feature | Method & path | Body |
|---|---|---|
| Lead list + stats | `GET /bdm/leads` | `?source=&status=&search=` → `{ leads[], sources, statuses, stats }` |
| Update a lead | `PUT /bdm/leads/{uuid}` | `{ status?, notes?, name?, email?, follow_up_at? }` |
| Mark contacted | `POST /bdm/leads/{uuid}/contacted` | — |

Lead `source` is captured at registration (so marketing attribution works).

---

## 11. External / CRM API keys 🆕  *(bonus — also usable by your app)*

Owners can mint API keys to drive the WhatsApp dashboard from their own CRM.
Your mobile app does **not** need these (it uses the user JWT), but the same
CRM endpoints exist if useful.

**Key management (JWT‑authed):**
| Feature | Method & path | Body |
|---|---|---|
| List keys | `GET /api-keys` | — |
| Create key | `POST /api-keys` | `{ name }` → plaintext key shown once |
| Revoke key | `DELETE /api-keys/{id}` | — |

**CRM API (authed with the API key, `Authorization: Bearer <api_key>`, base `…/api/v1/crm`):**
| Feature | Method & path | Body |
|---|---|---|
| Ping | `GET /crm/ping` | — |
| List / search contacts | `GET /crm/contacts` | `?search=&limit=` |
| Upsert contact | `POST /crm/contacts` | `{ wa_id, name?, ... }` |
| Send message | `POST /crm/messages` | `{ to, text }` or `{ to, template }` |

---

## 12. Push notifications (built & live) 🔔

Push is already implemented on the backend. The app only has to register its
push token after login; the server sends the pushes on the right events.

### Device registration (JWT‑authed)
| Feature | Method & path | Body | Returns |
|---|---|---|---|
| Register / refresh token | `POST /devices` | `{ token, provider?, platform? }` | `{ device: { id } }` |
| List my devices | `GET /devices` | — | `{ devices[] }` |
| Unregister (on logout) | `DELETE /devices` | `{ token }` | ok |

- `provider`: `"fcm"` (native Android/iOS via Firebase) or `"expo"` (Expo push). Default `expo`.
- `platform`: `"android"` \| `"ios"` \| `"web"`. Default `android`.
- Call `POST /devices` right after login and whenever FCM/APNs hands you a new
  token. Call `DELETE /devices` on logout. Max 10 devices per user (oldest dropped).
- Dead/unregistered tokens are pruned automatically by the server.

### App config (public — call on launch)
`GET /app/config` — **public** (no token), returns the mobile client's
forced‑update + maintenance switch (min supported version, update URL,
maintenance flag). Call it on app launch before login. For plan/role gating use
`GET /auth/me` (section 0).

### Events that trigger a push (already wired)
| Event | Push | `data.type` |
|---|---|---|
| New inbound WhatsApp message | "New WhatsApp message …" → users who can see the chat | `message` |
| Customer asks to talk to a human (bot hand‑off) | "Lead wants to talk to a human" | `lead_handoff` |
| **New hot lead detected** 🆕 | "🔥 New hot lead — {name}: {reason}" → owner/managers | `hot_lead` |
| New Google review | review alert → owner/managers | *(review)* |

Each push carries a `data` map (all string values) so the app can deep‑link, e.g.
`{ "type": "hot_lead", "conversation_id": "<uuid>", "contact_uuid": "<uuid>", "score": "92" }`.
Pushes for the same chat/event share a collapse key so 20 messages don't stack 20
cards.

### Server setup the owner must do once (for native FCM)
Expo push needs **no** keys. For native Android/iOS via Firebase, add to the
backend `.env` and run with a Firebase service‑account JSON:

```env
PUSH_FCM_ENABLED=true
FCM_CREDENTIALS_PATH=/absolute/path/to/firebase-service-account.json
# Optional: only notify the relevant users (owner/managers/assigned agent) instead of all devices
PUSH_TARGETED_RECIPIENTS=true
```

- Get the service‑account JSON from Firebase console → Project settings → Service
  accounts → *Generate new private key*. Put the file on the server (outside the
  web root) and point `FCM_CREDENTIALS_PATH` at it. **Do not commit it.**
- `FCM_SERVER_KEY` (legacy) is still read as a fallback if `PUSH_FCM_ENABLED` is
  off, but Google has deprecated legacy FCM — prefer the HTTP v1 path above.
- Reachability: the backend talks to `oauth2.googleapis.com` and
  `fcm.googleapis.com`; make sure the server can reach both.
- If none of these are set, push simply no‑ops — the app and all other features
  keep working.

> **Deploy note:** this needs `php artisan migrate` (the `device_tokens` table).

---

### Quick start for the app team
1. `POST /auth/login` → store `token`; refresh via `POST /auth/refresh` on 401.
2. `GET /auth/me` → read `plan_features`, `permissions`, `is_bdm` and build the
   menu/screens exactly like the web app gates them.
3. Call the module endpoints above with `Authorization: Bearer <token>`.
4. All list endpoints return `{ "data": [...] }`; single resources return
   `{ "data": {...} }`; errors return `{ "message": "...", "errors": {...} }`
   with the proper HTTP status (401 auth, 402 credits, 422 validation, 503 config).
