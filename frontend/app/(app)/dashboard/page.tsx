"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useUser } from "@/lib/user-context";
import { hasFeature } from "@/components/PlanGate";
import { api, Company } from "@/lib/api";
import { getToken } from "@/lib/auth";
import { getProduct, clearProduct, type ProductCtx } from "@/lib/product-context";

const ROLE_LABELS: Record<string, string> = {
  "super-admin": "Super Admin", "tenant-owner": "Admin", "agent": "Agent", "manager": "Admin", "user": "Agent",
};

type DashCard = {
  key: string; title: string; tag: string; icon: string; href: string; gradient: string; desc: string;
};

const CARDS: DashCard[] = [
  {
    key: "dash_whatsapp", title: "WhatsApp Marketing", tag: "Messaging", icon: "💬",
    href: "/inbox", gradient: "linear-gradient(135deg,#22c7f5,#3b82f6)",
    desc: "Team inbox, bulk campaigns, templates, AI chatbot and social publishing.",
  },
  {
    key: "dash_gbp", title: "Google Reviews / GBP", tag: "Reputation", icon: "⭐",
    href: "/gbp", gradient: "linear-gradient(135deg,#f6a609,#f26f21)",
    desc: "Monitor locations, read & reply to Google reviews, rating analytics.",
  },
  {
    key: "dash_leads", title: "Lead Management", tag: "Sales CRM", icon: "🎯",
    href: "/leads", gradient: "linear-gradient(135deg,#8b5cf6,#a855f7)",
    desc: "Capture leads from Google / Meta / manual, work them through a Kanban pipeline.",
  },
];

const ADMIN_LINKS = [
  { href: "/companies", icon: "🏢", title: "Companies", desc: "Create, suspend & assign plans to tenants.", gradient: "linear-gradient(135deg,#22c7f5,#3b82f6)" },
  { href: "/plans", icon: "📦", title: "Plans", desc: "Build plans & control dashboard access.", gradient: "linear-gradient(135deg,#8b5cf6,#a855f7)" },
  { href: "/settings", icon: "⚙️", title: "Settings", desc: "Platform configuration & integrations.", gradient: "linear-gradient(135deg,#3b82f6,#6366f1)" },
  { href: "/support", icon: "🎧", title: "Support", desc: "Tenant support tickets & requests.", gradient: "linear-gradient(135deg,#f6a609,#f26f21)" },
];

const PLAN_GRADS = [
  "linear-gradient(135deg,#22c7f5,#3b82f6)",
  "linear-gradient(135deg,#8b5cf6,#a855f7)",
  "linear-gradient(135deg,#f6a609,#f26f21)",
  "linear-gradient(135deg,#34d399,#059669)",
];

type Kpi = { numbers?: number; reviews?: number; rating?: number; leads?: number; won?: number };
type AdminStats = { companies: number; active: number; plans: number; users: number };

function statTile(grad: string, icon: string, val: string, lab: string) {
  return (
    <div className="hub-stat" style={{ ["--st-grad" as string]: grad } as React.CSSProperties}>
      <span className="st-glow" />
      <div className="st-ic">{icon}</div>
      <div className="st-val">{val}</div>
      <div className="st-lab">{lab}</div>
    </div>
  );
}

export default function DashboardHub() {
  const user = useUser();
  const router = useRouter();
  const roleName = user.roles?.[0] ? (ROLE_LABELS[user.roles[0]] ?? user.roles[0]) : null;
  const isAdmin = !!user.is_super_admin;

  const [kpi, setKpi] = useState<Kpi>({});
  // Product scope from the marketing page the user came in through. When set,
  // only that product's dashboard card is shown (GBP-only or WhatsApp-only).
  const [productCtx, setProductCtx] = useState<ProductCtx>(null);
  useEffect(() => { setProductCtx(getProduct()); }, []);
  const [admin, setAdmin] = useState<AdminStats | null>(null);
  const [adminCompanies, setAdminCompanies] = useState<Company[]>([]);
  const [adminPlans, setAdminPlans] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    const token = getToken();
    if (!token) return;

    if (isAdmin) {
      api.admin.companies(token).then((d) => {
        const companies = d.companies ?? [];
        setAdminCompanies(companies);
        setAdminPlans(d.plans ?? []);
        setAdmin({
          companies: companies.length,
          active: companies.filter((c) => c.status === "active").length,
          plans: d.plans?.length ?? 0,
          users: companies.reduce((s, c) => s + (c.users_count ?? 0), 0),
        });
      }).catch(() => {});
      return;
    }

    if (hasFeature(user, "dash_whatsapp")) {
      api.whatsapp.numbers(token).then((d) => setKpi((k) => ({ ...k, numbers: d.numbers.length }))).catch(() => {});
    }
    if (hasFeature(user, "dash_gbp")) {
      api.gbp.overview(token).then((d) => setKpi((k) => ({ ...k, reviews: d.stats.total_reviews, rating: d.stats.average_rating }))).catch(() => {});
    }
    if (hasFeature(user, "dash_leads")) {
      api.leads.list(token).then((d) => setKpi((k) => ({ ...k, leads: d.stats.total, won: d.stats.converted }))).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const workspace = isAdmin
    ? "Platform account"
    : `${user.tenant?.company_name ?? user.tenant?.name ?? "Your workspace"} · ${user.subscription?.plan_name ?? "No plan"}`;

  // Only show the dashboards the user's plan actually grants.
  const ownedCards = CARDS.filter((c) => hasFeature(user, c.key));
  // Apply the product scope (from the marketing page they came in through) ONLY
  // when the user actually owns that product. Otherwise a stale/mismatched scope
  // (e.g. "whatsapp" while the plan only has GBP) would wrongly show "No dashboard"
  // until the user clicks "Show all dashboards" — so fall back to all owned cards.
  const scopedKey = productCtx === "gbp" ? "dash_gbp" : productCtx === "whatsapp" ? "dash_whatsapp" : null;
  const scopedCards = scopedKey ? ownedCards.filter((c) => c.key === scopedKey) : ownedCards;
  const visibleCards = scopedCards.length > 0 ? scopedCards : ownedCards;
  // The view is genuinely scoped only when the scope is hiding some owned cards.
  const isScoped = visibleCards.length > 0 && visibleCards.length < ownedCards.length;

  return (
    <div className="hub">
      <div className="hub-top">
        <div className="brand-lockup">
          <span className="brand-mark brand-mark-lg">e</span>
          <span className="brand-word" style={{ fontSize: 26 }}>Eydia.ai</span>
        </div>
        <div className="hub-greet" style={{ textAlign: "right" }}>
          <h1>
            Welcome, {user.name}
            {roleName && <span className="hub-chip">{roleName}</span>}
          </h1>
          <p>{workspace} · {isAdmin ? "Manage your platform." : "Choose a dashboard to get started."}</p>
        </div>
      </div>

      {isAdmin ? (
        <>
          <div className="hub-stats">
            {statTile("linear-gradient(135deg,#22c7f5,#3b82f6)", "🏢", admin ? String(admin.companies) : "…", "Total companies")}
            {statTile("linear-gradient(135deg,#34d399,#059669)", "✅", admin ? String(admin.active) : "…", "Active companies")}
            {statTile("linear-gradient(135deg,#8b5cf6,#a855f7)", "📦", admin ? String(admin.plans) : "…", "Plans")}
            {statTile("linear-gradient(135deg,#f6a609,#f26f21)", "👥", admin ? String(admin.users) : "…", "Total users")}
          </div>

          <p className="hub-section-label">Manage platform</p>
          <div className="hub-grid">
            {ADMIN_LINKS.map((l) => (
              <Link key={l.href} href={l.href} className="hub-card hub-link" style={{ ["--card-grad" as string]: l.gradient } as React.CSSProperties}>
                <span className="hub-card-glow" />
                <div className="hub-ic">{l.icon}</div>
                <div className="hub-link-body">
                  <h3>{l.title}</h3>
                  <p>{l.desc}</p>
                </div>
              </Link>
            ))}
          </div>

          <p className="hub-section-label" style={{ marginTop: 30 }}>Customers by plan</p>
          <div className="hub-grid">
            {adminPlans.map((p, i) => {
              const count = adminCompanies.filter((c) => c.plan_name === p.name).length;
              return (
                <Link key={p.id} href={`/companies?plan=${encodeURIComponent(p.name)}`} className="hub-card hub-link" style={{ ["--card-grad" as string]: PLAN_GRADS[i % PLAN_GRADS.length] } as React.CSSProperties}>
                  <span className="hub-card-glow" />
                  <div className="hub-ic">📋</div>
                  <div className="hub-link-body">
                    <h3>{p.name}</h3>
                    <p>{count} customer{count === 1 ? "" : "s"} · View list →</p>
                  </div>
                </Link>
              );
            })}
            {adminCompanies.some((c) => !c.plan_name) && (
              <Link href="/companies?plan=__none__" className="hub-card hub-link" style={{ ["--card-grad" as string]: "linear-gradient(135deg,#94a3b8,#64748b)" } as React.CSSProperties}>
                <span className="hub-card-glow" />
                <div className="hub-ic">—</div>
                <div className="hub-link-body">
                  <h3>No plan</h3>
                  <p>{adminCompanies.filter((c) => !c.plan_name).length} customers · View list →</p>
                </div>
              </Link>
            )}
          </div>

          <p className="hub-foot">
            You&apos;re signed in as the platform super admin. Customer dashboards (WhatsApp, Reviews, Leads) belong to tenant workspaces and are managed per plan from <Link href="/plans">Plans</Link>.
          </p>
        </>
      ) : (
        <>
          <div className="hub-stats">
            {statTile("linear-gradient(135deg,#22c7f5,#3b82f6)", "💬", kpi.numbers != null ? String(kpi.numbers) : "—", "WhatsApp numbers")}
            {statTile("linear-gradient(135deg,#f6a609,#f26f21)", "⭐", kpi.rating != null ? `${kpi.rating}★` : "—", "Avg rating")}
            {statTile("linear-gradient(135deg,#fbbf24,#f59e0b)", "📝", kpi.reviews != null ? String(kpi.reviews) : "—", "Google reviews")}
            {statTile("linear-gradient(135deg,#8b5cf6,#a855f7)", "🎯", kpi.leads != null ? String(kpi.leads) : "—", kpi.won != null ? `Leads · ${kpi.won} won` : "Leads")}
          </div>

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <p className="hub-section-label" style={{ marginBottom: 0 }}>Your dashboards</p>
            {isScoped && (
              <button
                onClick={() => { clearProduct(); setProductCtx(null); }}
                style={{ background: "none", border: "none", color: "var(--accent, #5b6bf5)", cursor: "pointer", fontSize: 13, fontWeight: 600, padding: 0 }}
              >
                Show all dashboards →
              </button>
            )}
          </div>
          <div className="hub-grid">
            {visibleCards.map((c) => {
              const metric = c.key === "dash_whatsapp" ? (kpi.numbers != null ? `${kpi.numbers} number${kpi.numbers === 1 ? "" : "s"} connected` : "Loading…")
                : c.key === "dash_gbp" ? (kpi.reviews != null ? `${kpi.rating ?? 0}★ · ${kpi.reviews} reviews` : "Loading…")
                : (kpi.leads != null ? `${kpi.leads} leads · ${kpi.won ?? 0} won` : "Loading…");
              return (
                <div key={c.key} data-tour={c.key} className="hub-card" style={{ ["--card-grad" as string]: c.gradient } as React.CSSProperties}>
                  <span className="hub-card-glow" />
                  <div className="hub-ic">{c.icon}</div>
                  <div className="hub-tag">{c.tag}</div>
                  <h3 className="hub-title">{c.title}</h3>
                  <p className="hub-desc">{c.desc}</p>
                  <div className="hub-metric"><span className="dot" />{metric}</div>
                  <Link href={c.href} className="hub-open">Open dashboard →</Link>
                </div>
              );
            })}

            {/* "+ More Dashboards" card — shown whenever not every dashboard is
                visible, so it always sits beside the current card (like the
                Billing page's "+ More Plans"). If the plan owns more dashboards
                than are currently shown (scoped view), clicking reveals them;
                otherwise it takes the user to Billing to add more. */}
            {visibleCards.length > 0 && visibleCards.length < CARDS.length && (() => {
              // Expand (reveal owned-but-hidden dashboards) only when the scope is
              // actually hiding some; otherwise the card routes to Billing to add more.
              const canExpand = isScoped;
              return (
                <button
                  type="button"
                  onClick={() => {
                    if (canExpand) { clearProduct(); setProductCtx(null); }
                    else { router.push("/billing"); }
                  }}
                  className="hub-card"
                  style={{
                    display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
                    gap: 10, minHeight: 240, cursor: "pointer", textAlign: "center",
                    border: "2px dashed var(--accent, #5b6bf5)",
                    background: "linear-gradient(160deg, rgba(91,107,245,0.06), rgba(16,185,129,0.06))",
                  }}
                >
                  <span style={{
                    width: 52, height: 52, borderRadius: "50%", display: "grid", placeItems: "center",
                    fontSize: 28, fontWeight: 800, color: "#fff",
                    background: "linear-gradient(135deg, #10b981, #059669)",
                  }}>+</span>
                  <span style={{ fontSize: 17, fontWeight: 800 }}>More Dashboards</span>
                  <span className="muted" style={{ fontSize: 13, maxWidth: 220 }}>
                    {canExpand
                      ? "See all your dashboards included in your plan"
                      : "Add WhatsApp Marketing & Lead Management dashboards to your plan"}
                  </span>
                  <span style={{ color: "var(--accent, #5b6bf5)", fontWeight: 700, fontSize: 13.5 }}>
                    {canExpand ? "Show all dashboards →" : "View plans →"}
                  </span>
                </button>
              );
            })()}
          </div>

          {visibleCards.length === 0 && (
            <div className="panel" style={{ textAlign: "center", padding: "40px 24px", maxWidth: 520, margin: "8px auto 0" }}>
              <div style={{ fontSize: 44 }}>📦</div>
              <h3 style={{ margin: "12px 0 6px" }}>No dashboard in your plan yet</h3>
              <p className="muted" style={{ marginBottom: 18 }}>Your current plan doesn&apos;t include any dashboard. Pick a plan to get started.</p>
              <Link href="/billing" className="btn" style={{ display: "inline-block", width: "auto", padding: "11px 24px", textDecoration: "none" }}>
                View plans
              </Link>
            </div>
          )}

          <p className="hub-foot">
            Only the dashboards included in your plan are shown. Need another? <Link href="/billing">View plans</Link> to add it.
          </p>
        </>
      )}
    </div>
  );
}
