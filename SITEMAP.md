# Eydia.ai — Sitemap

A map of every page (frontend) and API area (backend) in the project.
Public SEO sitemap: `frontend/public/sitemap.xml` → served at `https://eydia.in/sitemap.xml`.

## 1. Public website (marketing — crawlable)

| Page | Path | Purpose |
|------|------|---------|
| Home | `/` | Overview of all three products + pricing |
| WhatsApp Marketing | `/whatsapp-marketing` | WhatsApp product landing + plans |
| Google Reviews / GBP | `/google-business-profile` | GBP product landing + plans |
| Features | `/features` | Full feature list |
| Our Work | `/our-work` | Portfolio / case studies |
| Pricing | `/pricing` | Plans & pricing (cycles, discounts) |
| About | `/about` | About the company |
| Contact | `/contact` | Contact details |
| Terms | `/terms` · `/terms-and-conditions` | Terms & conditions |
| Privacy | `/privacy` · `/privacy-policy` | Privacy policy |
| Pricing Policy | `/pricing-policy` | Pricing policy |
| Cancellation / Refund | `/cancellation-policy` | Refund policy |
| Shipping | `/shipping-policy` | Shipping policy |

## 2. Auth (not indexed)

| Page | Path |
|------|------|
| Login | `/login` |
| Register (OTP) | `/register` |
| Google OAuth callback | `/auth/*` |
| Delete account | `/delete-account` |

## 3. App — customer dashboards (login required)

**Hub**
- Dashboard hub — `/dashboard`

**💬 WhatsApp Marketing**
- WhatsApp Setup (connect numbers) — `/whatsapp`
- Inbox — `/inbox`
- Contacts — `/contacts`
- Hot List — `/hot-list`
- Black List — `/blacklist`
- Campaigns & Bulk Send — `/campaigns`
- Templates — `/templates`
- Chatbot — `/chatbot`
- Social publishing — `/social`

**⭐ Google Reviews / GBP**
- Home (overview) — `/gbp`
- Business Info — `/gbp-profile`
- Automation — `/gbp-automation`
- SEO — `/seo`
- AI Studio — `/ai-studio`

**🎯 Lead Management**
- Leads (Kanban CRM) — `/leads`
- Ad reports — `/ads`

**Account / billing**
- Billing & invoices — `/billing`
- Buy Credits — `/buy-credits`
- Invoicing — `/invoicing`
- Team — `/team`
- Agents — `/agents`
- Profile — `/profile`
- Support — `/support`
- Analytics — `/analytics`

## 4. App — super-admin (platform owner)

- Companies (tenants) — `/companies`
- Plans — `/plans`
- Pricing admin — `/pricing-admin`
- Credit Packs — `/credit-packs`
- Payments — `/payments`
- AI Insights — `/ai-insights`
- Our Clients — `/clients`
- Our Work — `/work`
- Settings (invoice, site footer, AI provider, homepage ratings) — `/settings`

## 5. Backend API (prefix `/api/v1`)

`auth` · `billing` · `whatsapp` · `campaigns` · `templates` · `chatbot` ·
`contacts` · `gbp` · `seo` · `social` · `leads` · `ads` · `analytics` ·
`invoicing` · `team` · `agents` · `support` · `assistant` · `ai` · `devices` ·
`admin` (super-admin: companies, plans, credit-packs, coupons, clients, work,
settings, site-settings, ai-settings).

Public (no auth): `/public/plans`, `/public/clients`, `/public/work`,
`/public/site-settings`, `/whatsapp/media/{uuid}`, `/app/config`.
