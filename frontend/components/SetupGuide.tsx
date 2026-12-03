"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

// Product-aware, first-time setup guide. After a customer buys a plan, it walks
// them step-by-step through setting up each dashboard their plan unlocks
// (open → connect → select location → sync …), spotlighting the exact button
// and dimming the rest. It spans pages, remembers progress, and runs once.

type Step = { path: string; selector?: string; title: string; body: string };

const SEQ: Record<string, Step[]> = {
  dash_gbp: [
    { path: "/dashboard", selector: '[data-tour="dash_gbp"]', title: "Google Reviews / GBP", body: "This is your Google dashboard. Click Next to open it and set it up step by step." },
    { path: "/gbp", selector: '[data-tour="gbp-connect-btn"]', title: "Step 1 — Connect Google", body: "Click Connect Google to link your Google Business Profile — it's free. We'll continue here once you're back." },
    { path: "/gbp", selector: '[data-tour="gbp-sync"]', title: "Step 2 — Sync your profile", body: "Click Sync Profile to pull your live Google locations and reviews into Eydia." },
    { path: "/gbp", selector: '[data-tour="gbp-locations"]', title: "Step 3 — Connect your location", body: "Open All locations, click Connect on the business you want to manage, then set it active." },
    { path: "/gbp", selector: '[data-tour="gbp-sync"]', title: "Step 4 — Sync your location", body: "Sync once more to pull the connected location's reviews, posts and insights." },
    { path: "/gbp", title: "Google setup done! 🎉", body: "Your profile is connected and synced — explore Reviews, Posts, SEO and AI Studio. AI review replies, auto-posts and AI images need a plan — upgrade anytime to unlock them." },
  ],
  dash_whatsapp: [
    { path: "/dashboard", selector: '[data-tour="dash_whatsapp"]', title: "WhatsApp Marketing", body: "This is your WhatsApp dashboard. Click Next to connect your number." },
    { path: "/whatsapp", selector: '[data-tour="wa-connect"]', title: "Step 1 — Connect WhatsApp", body: "Connect your WhatsApp Business number here to send messages, run campaigns and use the AI chatbot." },
    { path: "/whatsapp", title: "WhatsApp ready! 🎉", body: "Now open Inbox, Campaigns, Templates and Chatbot to start engaging your customers." },
  ],
  dash_leads: [
    { path: "/dashboard", selector: '[data-tour="dash_leads"]', title: "Lead Management", body: "This is your Leads dashboard. Click Next to open it." },
    { path: "/leads", title: "Capture & convert 🎉", body: "Track, assign and follow up every lead here — from Google, Meta or added manually — to win more business." },
  ],
};

const PRODUCT_ORDER = ["dash_gbp", "dash_whatsapp", "dash_leads"];

export function SetupGuide({ planFeatures, accountKey, enabled }: { planFeatures: string[] | null | undefined; accountKey: string; enabled: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const built = useRef(false);
  // Per-account keys so every new workspace is guided once (not once per browser).
  const DONE_KEY = `eydia_setup_done_${accountKey}`;
  const POS_KEY = `eydia_setup_pos_${accountKey}`;
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [idx, setIdx] = useState(0);
  const [active, setActive] = useState(false);
  const [rect, setRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    if (!enabled || built.current) return;
    let done = true;
    try { done = localStorage.getItem(DONE_KEY) === "1"; } catch { done = false; }
    if (done) { built.current = true; return; }
    const products = planFeatures ? PRODUCT_ORDER.filter((k) => planFeatures.includes(k)) : [];
    const seq = products.flatMap((k) => SEQ[k] ?? []);
    if (seq.length === 0) return; // no plan yet → nothing to set up
    built.current = true;
    let start = 0;
    try { const s = localStorage.getItem(POS_KEY); if (s != null) start = Math.min(parseInt(s, 10) || 0, seq.length - 1); } catch { /* ignore */ }
    // If the user opened a later page directly (e.g. landed on /gbp), begin at the
    // first step for that page instead of the dashboard card.
    const here = seq.findIndex((s) => s.path === pathname || pathname.startsWith(s.path + "/"));
    if (here > start) start = here;
    setSteps(seq);
    setIdx(start);
    const t = setTimeout(() => setActive(true), 900);
    return () => clearTimeout(t);
  }, [enabled, planFeatures]);

  const step = steps?.[idx];
  const onThisPage = !!step && (step.path === pathname || pathname.startsWith(step.path + "/"));

  // When the user navigates to a page that belongs to a later step (e.g. opens
  // the GBP dashboard directly, or clicks a dashboard card instead of "Next"),
  // jump the guide forward to that page's first step so it keeps guiding.
  useEffect(() => {
    if (!active || !steps) return;
    const cur = steps[idx];
    if (cur && (cur.path === pathname || pathname.startsWith(cur.path + "/"))) return;
    const ahead = steps.findIndex((s, i) => i > idx && (s.path === pathname || pathname.startsWith(s.path + "/")));
    if (ahead >= 0) {
      setIdx(ahead);
      try { localStorage.setItem(POS_KEY, String(ahead)); } catch { /* ignore */ }
    }
  }, [pathname, active, steps, idx]);

  const measure = useCallback(() => {
    if (!step?.selector) { setRect(null); return; }
    const el = document.querySelector(step.selector) as HTMLElement | null;
    setRect(el ? el.getBoundingClientRect() : null);
  }, [step]);

  useEffect(() => {
    if (!active || !onThisPage) return;
    measure();
    const on = () => measure();
    window.addEventListener("resize", on);
    window.addEventListener("scroll", on, true);
    const t = setInterval(measure, 400);
    return () => {
      window.removeEventListener("resize", on);
      window.removeEventListener("scroll", on, true);
      clearInterval(t);
    };
  }, [active, onThisPage, measure]);

  function persist(i: number) { try { localStorage.setItem(POS_KEY, String(i)); } catch { /* ignore */ } }
  function finish() { try { localStorage.setItem(DONE_KEY, "1"); } catch { /* ignore */ } setActive(false); setSteps(null); }
  function go(i: number) {
    if (!steps) return;
    if (i >= steps.length) { finish(); return; }
    setIdx(i); persist(i);
    if (steps[i].path !== pathname) router.push(steps[i].path);
  }

  if (!active || !steps || !step || !onThisPage) return null;

  const total = steps.length;
  const pad = 8;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const spot = rect && rect.width > 0
    ? { top: rect.top - pad, left: rect.left - pad, w: rect.width + pad * 2, h: rect.height + pad * 2 }
    : null;

  const cardW = Math.min(360, vw - 32);
  let cardStyle: React.CSSProperties;
  if (spot) {
    const below = spot.top + spot.h + 16;
    const placeBelow = below + 210 < vh;
    const top = placeBelow ? below : Math.max(16, spot.top - 222);
    const left = Math.min(Math.max(16, spot.left), vw - cardW - 16);
    cardStyle = { position: "fixed", top, left, width: cardW };
  } else {
    cardStyle = { position: "fixed", top: "50%", left: "50%", transform: "translate(-50%,-50%)", width: cardW };
  }

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 4000 }}>
      <div style={{ position: "absolute", inset: 0, background: spot ? "transparent" : "rgba(15,23,42,.62)" }} />
      {spot && (
        <div style={{
          position: "fixed", top: spot.top, left: spot.left, width: spot.w, height: spot.h,
          borderRadius: 12, boxShadow: "0 0 0 9999px rgba(15,23,42,.62)",
          outline: "3px solid #2160ef", outlineOffset: 2, transition: "all .25s ease", pointerEvents: "none",
        }} />
      )}
      <div style={{
        ...cardStyle, background: "#fff", color: "#0f1b2d", borderRadius: 16, padding: "18px 20px",
        boxShadow: "0 24px 60px rgba(0,0,0,.35)", border: "1px solid #e6e9f2",
      }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <span style={{ fontSize: 11, fontWeight: 800, color: "#2160ef", letterSpacing: ".04em" }}>SETUP {idx + 1} / {total}</span>
          <button onClick={finish} style={{ border: "none", background: "transparent", color: "#9aa3b5", cursor: "pointer", fontSize: 13, fontWeight: 700 }}>Skip ✕</button>
        </div>
        <h3 style={{ margin: "0 0 6px", fontSize: 17 }}>{step.title}</h3>
        <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, color: "#475069" }}>{step.body}</p>
        {step.selector && !spot && (
          <p style={{ margin: "8px 0 0", fontSize: 12.5, color: "#16a34a", fontWeight: 700 }}>✓ Already done this? Click Next to continue.</p>
        )}
        <div style={{ display: "flex", gap: 5, margin: "14px 0" }}>
          {steps.map((_, k) => (
            <span key={k} style={{ height: 5, flex: 1, borderRadius: 4, background: k <= idx ? "#2160ef" : "#e6e9f2" }} />
          ))}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <button onClick={() => go(idx - 1)} disabled={idx === 0}
            style={{ border: "1px solid #e6e9f2", background: "#fff", color: idx === 0 ? "#c4cad6" : "#475069", borderRadius: 10, padding: "9px 16px", fontSize: 13.5, fontWeight: 700, cursor: idx === 0 ? "default" : "pointer" }}>
            Back
          </button>
          <button onClick={() => go(idx + 1)}
            style={{ border: "none", background: "linear-gradient(120deg,#2160ef,#6a22f0)", color: "#fff", borderRadius: 10, padding: "9px 20px", fontSize: 13.5, fontWeight: 800, cursor: "pointer" }}>
            {idx >= total - 1 ? "Finish" : "Next →"}
          </button>
        </div>
      </div>
    </div>
  );
}
