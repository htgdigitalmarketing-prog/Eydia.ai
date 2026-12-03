"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { getToken } from "@/lib/auth";

// Product-aware setup guide. It walks a customer step-by-step through setting up
// each dashboard their plan unlocks (open → connect → sync → choose a location …),
// spotlighting the exact button and dimming the rest. It keeps guiding — for new
// AND existing users — until the setup is actually done (a GBP location connected,
// a WhatsApp number connected), then disappears on its own. "Skip" hides it for
// the current browser session; it returns next visit until setup is complete.

type Step = { path: string; selector?: string; title: string; body: string; gate?: "google" };

const SEQ: Record<string, Step[]> = {
  dash_gbp: [
    { path: "/dashboard", selector: '[data-tour="dash_gbp"]', title: "Google Reviews / GBP", body: "This is your Google dashboard. Click Next to open it and set it up step by step." },
    { path: "/gbp", selector: '[data-tour="gbp-connect-btn"]', gate: "google", title: "Step 1 — Connect Google", body: "Click the highlighted Connect Google button to link your Google Business Profile — it's free. We'll move to the next step automatically once it's connected." },
    { path: "/gbp", selector: '[data-tour="gbp-sync"]', title: "Step 2 — Sync your profile", body: "Click Sync Profile to pull your live Google locations and reviews into Eydia." },
    { path: "/gbp", selector: '[data-tour="gbp-locations"]', title: "Step 3 — Connect your location", body: "Open All locations, click Connect on the business you want to manage, then set it active." },
    { path: "/gbp", selector: '[data-tour="gbp-sync"]', title: "Step 4 — Sync your location", body: "Sync once more to pull the connected location's reviews, posts and insights. That completes setup!" },
  ],
  dash_whatsapp: [
    { path: "/dashboard", selector: '[data-tour="dash_whatsapp"]', title: "WhatsApp Marketing", body: "This is your WhatsApp dashboard. Click Next to connect your number." },
    { path: "/whatsapp", selector: '[data-tour="wa-connect"]', title: "Connect WhatsApp", body: "Connect your WhatsApp Business number here to send messages, run campaigns and use the AI chatbot." },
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
  const SKIP_KEY = `eydia_setup_skip_${accountKey}`;

  const products = (planFeatures && planFeatures.length ? planFeatures : ["dash_gbp"]).filter((k) => PRODUCT_ORDER.includes(k));
  const prodKey = products.join(",");
  const needGbp = products.includes("dash_gbp");
  const needWa = products.includes("dash_whatsapp");

  const [gbpConn, setGbpConn] = useState<boolean | null>(null);
  const [googleConn, setGoogleConn] = useState<boolean | null>(null);
  const [waConn, setWaConn] = useState<boolean | null>(null);
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [idx, setIdx] = useState(0);
  const [active, setActive] = useState(false);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const skipped = useRef(false);

  // Real setup state → decides whether the guide still needs to run.
  const checkState = useCallback(async () => {
    const token = getToken();
    if (!token) return;
    if (needGbp) {
      try {
        const o = await api.gbp.overview(token);
        const used = o.slots_used ?? o.slots_connected ?? (o.locations?.filter((l) => !l.locked).length ?? 0);
        setGbpConn((used ?? 0) >= 1);
      } catch { setGbpConn(false); }
      // Whether the Google ACCOUNT is linked (separate from a connected location).
      try { const c = await api.gbp.connection(token); setGoogleConn(!!c.connected); }
      catch { setGoogleConn(false); }
    }
    if (needWa) {
      try { const r = await api.whatsapp.numbers(token); setWaConn((r.numbers?.length ?? 0) >= 1); }
      catch { setWaConn(false); }
    }
  }, [needGbp, needWa]);

  // On mount: unless dismissed this session, build the sequence + fetch state.
  useEffect(() => {
    if (!enabled) return;
    try { if (sessionStorage.getItem(SKIP_KEY) === "1") { skipped.current = true; return; } } catch { /* ignore */ }
    if (products.length === 0) return;
    setSteps(products.flatMap((k) => SEQ[k] ?? []));
    checkState();
  }, [enabled, prodKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const complete = (!needGbp || gbpConn === true) && (!needWa || waConn === true);
  const stateReady = (!needGbp || gbpConn !== null) && (!needWa || waConn !== null);

  // Activate once we know the state and setup is still incomplete.
  useEffect(() => {
    if (active || skipped.current || !steps || !stateReady) return;
    if (complete) { setSteps(null); return; } // already set up → nothing to do
    const seq = steps;
    let start = 0;
    const here = seq.findIndex((s) => s.path === pathname || pathname.startsWith(s.path + "/"));
    if (here > 0) start = here;
    setIdx(start);
    const t = setTimeout(() => setActive(true), 700);
    return () => clearTimeout(t);
  }, [steps, stateReady, complete, active]); // eslint-disable-line react-hooks/exhaustive-deps

  // Poll state while active so the guide disappears the moment setup completes.
  useEffect(() => {
    if (!active) return;
    const t = setInterval(checkState, 4000);
    return () => clearInterval(t);
  }, [active, checkState]);
  useEffect(() => {
    if (active && complete) { setActive(false); setSteps(null); } // auto-finish on real completion
  }, [active, complete]);

  // Persist the Google-connect guidance: every time the user enters the GBP page
  // while Google still isn't connected, re-show the connect step — even if they
  // dismissed it earlier. It stops once Google is connected.
  const wasOnGbp = useRef(false);
  useEffect(() => {
    const onGbp = pathname === "/gbp" || pathname.startsWith("/gbp/");
    const entering = onGbp && !wasOnGbp.current;
    wasOnGbp.current = onGbp;
    if (!entering || !steps || complete) return;
    if (!(needGbp && googleConn === false)) return;
    const ci = steps.findIndex((s) => s.gate === "google");
    setIdx(ci >= 0 ? ci : 0);
    skipped.current = false;
    setActive(true);
  }, [pathname, steps, complete, needGbp, googleConn]);

  // Follow navigation: jump to the current page's step when the user moves there.
  useEffect(() => {
    if (!active || !steps) return;
    const cur = steps[idx];
    if (cur && (cur.path === pathname || pathname.startsWith(cur.path + "/"))) return;
    const ahead = steps.findIndex((s, i) => i > idx && (s.path === pathname || pathname.startsWith(s.path + "/")));
    if (ahead >= 0) setIdx(ahead);
  }, [pathname, active, steps, idx]);

  const step = steps?.[idx];
  const onThisPage = !!step && (step.path === pathname || pathname.startsWith(step.path + "/"));

  // Auto-advance past a gated step once its condition is met — e.g. after the
  // user connects Google, move straight to the Sync step (no extra click).
  useEffect(() => {
    if (!active || !step) return;
    if (step.gate === "google" && googleConn === true && steps && idx < steps.length - 1) {
      setIdx(idx + 1);
    }
  }, [active, step, googleConn, idx, steps]);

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

  function skip() {
    skipped.current = true;
    try { sessionStorage.setItem(SKIP_KEY, "1"); } catch { /* ignore */ }
    setActive(false); // keep steps so the connect guide can return while Google is unconnected
  }
  function go(i: number) {
    if (!steps) return;
    if (i >= steps.length) { skip(); return; } // reached the end → dismiss for this session
    setIdx(i);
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
    <div style={{ position: "fixed", inset: 0, zIndex: 4000, pointerEvents: "none" }}>
      {spot ? (
        <>
          {/* Blur + tint everything AROUND the highlighted element (4 strips), so
              only the spotlighted button stays sharp and clickable. */}
          {([
            { top: 0, left: 0, right: 0, height: Math.max(0, spot.top) },
            { top: spot.top + spot.h, left: 0, right: 0, bottom: 0 },
            { top: spot.top, left: 0, width: Math.max(0, spot.left), height: spot.h },
            { top: spot.top, left: spot.left + spot.w, right: 0, height: spot.h },
          ] as React.CSSProperties[]).map((s, i) => (
            <div key={i} style={{
              position: "fixed", ...s, pointerEvents: "auto",
              background: "rgba(15,23,42,.30)",
              backdropFilter: "blur(5px)", WebkitBackdropFilter: "blur(5px)",
            }} />
          ))}
          {/* Highlight ring around the spotlighted element (visual only). */}
          <div style={{
            position: "fixed", top: spot.top, left: spot.left, width: spot.w, height: spot.h,
            borderRadius: 12, outline: "3px solid #2160ef", outlineOffset: 2,
            boxShadow: "0 0 0 4px rgba(33,96,239,.25)", transition: "all .2s ease", pointerEvents: "none",
          }} />
        </>
      ) : (
        <div style={{ position: "absolute", inset: 0, background: "rgba(15,23,42,.35)", backdropFilter: "blur(5px)", WebkitBackdropFilter: "blur(5px)", pointerEvents: "auto" }} />
      )}
      <div style={{
        ...cardStyle, pointerEvents: "auto", background: "#fff", color: "#0f1b2d", borderRadius: 16, padding: "18px 20px",
        boxShadow: "0 24px 60px rgba(0,0,0,.35)", border: "1px solid #e6e9f2",
      }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <span style={{ fontSize: 11, fontWeight: 800, color: "#2160ef", letterSpacing: ".04em" }}>SETUP {idx + 1} / {total}</span>
          <button onClick={skip} style={{ border: "none", background: "transparent", color: "#9aa3b5", cursor: "pointer", fontSize: 13, fontWeight: 700 }}>Skip ✕</button>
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
            {idx >= total - 1 ? "Got it" : "Next →"}
          </button>
        </div>
      </div>
    </div>
  );
}
