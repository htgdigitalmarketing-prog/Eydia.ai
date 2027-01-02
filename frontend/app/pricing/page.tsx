"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api, CyclePrice, PricingOffer, PublicPlan } from "@/lib/api";
import { getToken } from "@/lib/auth";
import { LandingHeader, LandingFooter } from "@/components/landing-kit";

// Public pricing page. Cycles, per-cycle discounts and the limited-time launch
// offer (countdown) are all BACKEND-MANAGED (/public/plans).

const FEATURE_LABELS: Record<string, string> = {
  dash_whatsapp: "WhatsApp Marketing", dash_gbp: "Google Reviews / GBP", dash_leads: "Lead Management",
  reports: "Reports", advanced_reports: "Advanced reports", export: "Data export", social: "Social publishing",
  chatbot: "AI Chatbot", automations: "Automations", api_access: "API access", seo: "SEO toolkit", ads: "Ad reports", invoicing: "Invoicing",
};

const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

function Countdown({ endsAt }: { endsAt: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const ms = new Date(endsAt).getTime() - now;
  if (ms <= 0) return null;
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    <span style={{ fontVariantNumeric: "tabular-nums", fontWeight: 800 }}>
      {d > 0 ? `${d}d ` : ""}{pad(h)}:{pad(m)}:{pad(sec)}
    </span>
  );
}

export default function PricingPage() {
  const [plans, setPlans] = useState<PublicPlan[]>([]);
  const [offer, setOffer] = useState<PricingOffer | null>(null);
  const [cycle, setCycle] = useState<string>("");
  const [loggedIn, setLoggedIn] = useState(false);
  const [loading, setLoading] = useState(true);
  const grad = "linear-gradient(120deg,#6a3cf0 0%,#4322d0 58%,#2a2361 100%)";

  useEffect(() => {
    setLoggedIn(!!getToken());
    api.publicPlans().then((r) => {
      setPlans(r.plans);
      setOffer(r.offer ?? null);
      // Default to the cycle with the biggest discount (usually yearly).
      const cps = r.plans[0]?.cycle_prices ?? [];
      const best = [...cps].sort((a, b) => b.discount_percent - a.discount_percent)[0];
      setCycle(best?.key ?? cps[0]?.key ?? "monthly");
    }).catch(() => {}).finally(() => setLoading(false));
  }, []);

  // Focus a single product's plan (from /pricing?focus=whatsapp | gbp): highlight
  // it and blur the rest so the customer can buy their chosen plan without noise.
  const [focus, setFocus] = useState<string>("");
  useEffect(() => {
    if (typeof window === "undefined") return;
    setFocus((new URLSearchParams(window.location.search).get("focus") || "").toLowerCase());
  }, []);

  const cycles: CyclePrice[] = useMemo(() => plans[0]?.cycle_prices ?? [], [plans]);
  const start = loggedIn ? "/billing" : "/register";
  const cp = (p: PublicPlan) => p.cycle_prices.find((c) => c.key === cycle) ?? p.cycle_prices[0];

  // "whatsapp" = WhatsApp-only plan, "gbp" = Google-only, "both" = combined.
  const planKind = (p: PublicPlan): "whatsapp" | "gbp" | "both" => {
    const w = !!p.features?.dash_whatsapp, g = !!p.features?.dash_gbp;
    if (w && !g) return "whatsapp";
    if (g && !w) return "gbp";
    return "both";
  };
  const isFocused = (p: PublicPlan) =>
    !focus || (focus === "whatsapp" && planKind(p) === "whatsapp") || (focus === "gbp" && planKind(p) === "gbp");
  const focusLabel = focus === "whatsapp" ? "WhatsApp Marketing" : focus === "gbp" ? "Google Reviews / GBP" : "";

  return (
    <div style={{ background: "#f6f7fb", color: "#17123f", fontFamily: "'Hind',Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif", minHeight: "100vh" }}>
      <style>{`
        .pr-wrap{max-width:1040px;margin:0 auto;padding:0 20px;}
        .pr-card{background:#fff;border:1px solid #eceef6;border-radius:20px;}
        .pr-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;align-items:start;}
        .pr-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;border-radius:12px;font-weight:700;text-decoration:none;cursor:pointer;}
        @media(max-width:860px){.pr-grid{grid-template-columns:1fr;}}
      `}</style>

      <LandingHeader active="/pricing" />

      <section style={{ background: grad, color: "#fff", padding: "54px 0 70px", textAlign: "center" }}>
        <div className="pr-wrap">
          {offer?.active && (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 10, background: "rgba(255,255,255,.16)", border: "1px solid rgba(255,255,255,.3)", borderRadius: 999, padding: "7px 16px", marginBottom: 14, fontSize: 13.5, fontWeight: 800 }}>
              ⚡ {offer.label || "LAUNCH PRICE — LIMITED TIME"}
              {offer.ends_at && <span style={{ background: "#fff", color: "#4322d0", borderRadius: 999, padding: "2px 10px" }}>ENDS IN <Countdown endsAt={offer.ends_at} /></span>}
            </div>
          )}
          <div style={{ fontSize: 13, fontWeight: 800, letterSpacing: ".12em", textTransform: "uppercase", opacity: .85 }}>Plans &amp; pricing</div>
          <h1 style={{ fontSize: 42, fontWeight: 800, fontFamily: "'Baloo 2',sans-serif", margin: "8px 0 10px", letterSpacing: "-.01em" }}>Your next stage of growth starts here</h1>
          <p style={{ opacity: .93, maxWidth: 560, margin: "0 auto 22px" }}>Start with Google visibility or put all three Eydia AI agents to work. Cancel anytime.</p>
          <div style={{ display: "inline-flex", background: "rgba(255,255,255,.16)", borderRadius: 999, padding: 4, gap: 4, flexWrap: "wrap" }}>
            {cycles.map((c) => (
              <button key={c.key} onClick={() => setCycle(c.key)} style={{
                border: "none", cursor: "pointer", padding: "9px 18px", borderRadius: 999, fontSize: 13.5, fontWeight: 800,
                background: cycle === c.key ? "#fff" : "transparent", color: cycle === c.key ? "#4322d0" : "#fff",
              }}>
                {c.label}{c.discount_percent > 0 && <span style={{ fontSize: 11, marginLeft: 5, color: cycle === c.key ? "#16a34a" : "#dff7e6" }}>−{c.discount_percent}%</span>}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section style={{ padding: "40px 0 60px", marginTop: -40 }}>
        <div className="pr-wrap">
          {focus && focusLabel && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", background: "#fff", border: "1px solid #d5d2ee", borderRadius: 14, padding: "12px 18px", marginBottom: 18 }}>
              <span style={{ fontSize: 14, fontWeight: 700, color: "#1f2b45" }}>⭐ Showing your <span style={{ color: "#4322d0" }}>{focusLabel}</span> plan</span>
              <button onClick={() => setFocus("")} style={{ border: "1px solid #d5d2ee", background: "#ecebff", color: "#4322d0", borderRadius: 10, padding: "7px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>View all plans</button>
            </div>
          )}
          {loading ? (
            <div className="pr-card" style={{ padding: 40, textAlign: "center", color: "#7b8498" }}>Loading plans…</div>
          ) : (
            <div className="pr-grid">
              {plans.map((p, i) => {
                const price = cp(p);
                const total = price?.price ?? p.price;
                const months = price?.months ?? 1;
                const perMonth = total > 0 && months > 1 ? price!.per_month : total;
                const focused = isFocused(p);
                const featured = focus ? focused : (i === 1 || plans.length === 1);
                const on = Object.entries(p.features || {}).filter(([, v]) => v).map(([k]) => FEATURE_LABELS[k]).filter(Boolean);
                return (
                  <div key={p.id} className="pr-card" style={{
                    padding: 26, position: "relative", transition: "all .25s",
                    ...(featured ? { border: "2px solid #4322d0", boxShadow: "0 20px 50px rgba(67,34,208,.12)" } : {}),
                    ...(focus && !focused ? { filter: "blur(2.5px) grayscale(.4)", opacity: .45, transform: "scale(.97)", pointerEvents: "none" } : {}),
                    ...(focus && focused ? { transform: "scale(1.02)" } : {}),
                  }}>
                    {featured && <span style={{ position: "absolute", top: -12, left: "50%", transform: "translateX(-50%)", background: grad, color: "#fff", fontSize: 11.5, fontWeight: 800, padding: "4px 12px", borderRadius: 999 }}>{focus && focused ? "YOUR PLAN" : "MOST POPULAR"}</span>}
                    <div style={{ fontSize: 13, fontWeight: 800, color: "#4322d0", textTransform: "uppercase", letterSpacing: ".06em" }}>{p.name}</div>
                    {p.description && <div style={{ color: "#7b8498", fontSize: 13, marginTop: 4, minHeight: 34 }}>{p.description}</div>}
                    <div style={{ margin: "14px 0 2px", display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 38, fontWeight: 900 }}>{total === 0 ? "Free" : inr(perMonth)}</span>
                      {total > 0 && <span style={{ color: "#7b8498", fontSize: 15, fontWeight: 700 }}>/month</span>}
                      {total > 0 && price && price.discount_percent > 0 && <span style={{ background: "#fff4e5", color: "#8a5a00", borderRadius: 8, padding: "2px 8px", fontSize: 12, fontWeight: 800 }}>{price.discount_percent}% OFF</span>}
                    </div>
                    {total > 0 && (
                      <div style={{ fontSize: 12.5, color: "#16a34a", fontWeight: 700 }}>
                        {months > 1 ? `billed annually · ${inr(total)}/year` : "billed monthly"}
                        {price && price.discount_percent > 0 && <span style={{ color: "#aab2c3", textDecoration: "line-through", fontWeight: 600, marginLeft: 8 }}>{inr(price.list)}</span>}
                      </div>
                    )}
                    <div style={{ fontSize: 12, color: "#9aa3b5" }}>incl. GST · cancel anytime</div>
                    <Link href={start} className="pr-btn" style={{ width: "100%", marginTop: 16, padding: "12px", ...(featured ? { background: grad, color: "#fff" } : { background: "#ecebff", color: "#4322d0" }) }}>{total === 0 ? "Start free" : "Get started"} →</Link>
                    <div style={{ marginTop: 18, display: "grid", gap: 9 }}>
                      {on.map((f) => (
                        <div key={f} style={{ display: "flex", gap: 9, alignItems: "center", fontSize: 13.5 }}><span style={{ color: "#16a34a", fontWeight: 900 }}>✓</span>{f}</div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <div style={{ textAlign: "center", marginTop: 26, color: "#7b8498", fontSize: 13 }}>
            Autopay renews automatically — cancel anytime from Billing. Have a coupon? Apply it at checkout.
          </div>
        </div>
      </section>

      <LandingFooter />
    </div>
  );
}
