"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { api } from "@/lib/api";
import { getToken } from "@/lib/auth";
import { getProduct, type ProductCtx } from "@/lib/product-context";

// Mandatory, state-driven onboarding guide. It walks a new customer through
// setting up the ONE product they registered for — Google Business Profile or
// WhatsApp — step by step, highlighting ONLY the button they need to tap right
// now and explaining what comes next. It advances automatically as each step is
// completed; there are no Next/Skip buttons. The guide only appears once the
// relevant button is on screen (it never covers the whole screen), so the
// dashboard is always usable, and it disappears once setup is finished.
//
// Product scope: GBP registrants only ever see the Google steps (on /gbp) and
// WhatsApp registrants only the WhatsApp steps (on /whatsapp) — never both.

type Step = { sel: string; title: string; body: string; next: string };

const GBP_STEPS: Step[] = [
  { sel: '[data-tour="gbp-connect-btn"]', title: "Step 1 of 4 — Connect Google", body: "Tap the highlighted Connect Google button to link your Google Business Profile. It's free.", next: "Sync your locations from Google" },
  { sel: '[data-tour="gbp-sync"]', title: "Step 2 of 4 — Sync locations", body: "Tap Sync Profile to pull your business locations from Google.", next: "Pick the location you want to manage" },
  { sel: '[data-tour="gbp-locations"]', title: "Step 3 of 4 — Select your location", body: "Open All locations and tap Connect on the business you want to manage.", next: "Sync the profile to load reviews & insights" },
  { sel: '[data-tour="gbp-sync"]', title: "Step 4 of 4 — Sync profile", body: "Tap Sync Profile again to load your location's reviews, posts and insights.", next: "All set — start reading & replying to your reviews" },
];

const WA_STEPS: Step[] = [
  { sel: '[data-tour="wa-connect"]', title: "Step 1 of 2 — Connect WhatsApp", body: "Tap Connect WhatsApp and finish Meta's quick sign-up (or enter your Cloud API details) to link your business number.", next: "Register the number so it can send messages" },
  { sel: '[data-tour="wa-register"]', title: "Step 2 of 2 — Register your number", body: "Tap Register, set a 6-digit PIN and confirm. This activates your number on the WhatsApp Cloud API so you can start messaging.", next: "All set — open your Inbox and create your first template" },
];

const THEME: Record<"gbp" | "whatsapp", { kicker: string; accent: string }> = {
  gbp: { kicker: "GOOGLE SETUP", accent: "#2160ef" },
  whatsapp: { kicker: "WHATSAPP SETUP", accent: "#16a34a" },
};

export function SetupGuide({ planFeatures, enabled }: { planFeatures: string[] | null | undefined; enabled: boolean; accountKey?: string }) {
  const pathname = usePathname();

  // Which single product this account should be guided through. Prefer the
  // product the user registered through (persisted at sign-up); otherwise infer
  // from the plan: a GBP-only plan → Google, a WhatsApp-only plan → WhatsApp.
  // No-plan / free users default to the free Google flow (as before).
  const [product, setProduct] = useState<ProductCtx | undefined>(undefined);
  useEffect(() => {
    const stored = getProduct();
    if (stored) { setProduct(stored); return; }
    const f = planFeatures ?? [];
    const gbp = f.length === 0 || f.includes("dash_gbp");
    const wa = f.includes("dash_whatsapp");
    setProduct(wa && !gbp ? "whatsapp" : "gbp");
  }, [planFeatures]);

  const onGbp = pathname === "/gbp" || pathname.startsWith("/gbp/");
  const onWa = pathname === "/whatsapp" || pathname.startsWith("/whatsapp/");
  // The active flow: only on the product's own dashboard page, and only for the
  // product this account is scoped to.
  const mode: "gbp" | "whatsapp" | null =
    product === undefined ? null
    : onGbp && product === "gbp" ? "gbp"
    : onWa && (product === "whatsapp" || (planFeatures ?? []).includes("dash_whatsapp")) ? "whatsapp"
    : null;

  // ── Google Business Profile setup state ─────────────────────────────────────
  const [googleConn, setGoogleConn] = useState<boolean | null>(null);
  const [slotsUsed, setSlotsUsed] = useState<number | null>(null);
  const [availLocs, setAvailLocs] = useState<number | null>(null);
  const [lastSynced, setLastSynced] = useState<string | null>(null);
  const syncBaseline = useRef<string | null | undefined>(undefined);

  const checkGbp = useCallback(async () => {
    const token = getToken();
    if (!token) return;
    try { const c = await api.gbp.connection(token); setGoogleConn(!!c.connected); } catch { setGoogleConn(false); }
    try {
      const o = await api.gbp.overview(token);
      const used = o.slots_used ?? o.slots_connected ?? (o.locations?.filter((l) => !l.locked).length ?? 0);
      setSlotsUsed(used ?? 0);
      setAvailLocs((o.hidden_locations?.length ?? 0) + (used ?? 0));
      setLastSynced(o.summary?.last_synced_at ?? null);
    } catch { setSlotsUsed((v) => v ?? 0); setAvailLocs((v) => v ?? 0); }
  }, []);

  // ── WhatsApp setup state ────────────────────────────────────────────────────
  const [waConnected, setWaConnected] = useState<boolean | null>(null);
  const [waRegistered, setWaRegistered] = useState<boolean | null>(null);

  const checkWa = useCallback(async () => {
    const token = getToken();
    if (!token) return;
    try {
      const n = await api.whatsapp.numbers(token);
      setWaConnected(n.numbers.length > 0);
      setWaRegistered(n.numbers.some((x) => x.is_registered || x.coexistence));
    } catch { setWaConnected((v) => v ?? false); setWaRegistered((v) => v ?? false); }
  }, []);

  // Poll the relevant setup state only while a flow is on screen.
  useEffect(() => {
    if (!enabled || !mode) return;
    const run = mode === "gbp" ? checkGbp : checkWa;
    run();
    const iv = setInterval(run, 3500);
    return () => clearInterval(iv);
  }, [enabled, mode, checkGbp, checkWa]);

  // Baseline the GBP synced time the moment a location is connected, so the
  // final "sync profile" step completes only after the user syncs again.
  useEffect(() => {
    if ((slotsUsed ?? 0) >= 1) {
      if (syncBaseline.current === undefined) syncBaseline.current = lastSynced ?? null;
    } else {
      syncBaseline.current = undefined;
    }
  }, [slotsUsed, lastSynced]);

  // Resolve the current step for the active flow.
  let steps: Step[] = [];
  let ready = false;
  let done: boolean[] = [];
  if (mode === "gbp") {
    steps = GBP_STEPS;
    ready = googleConn !== null && slotsUsed !== null;
    done = [
      googleConn === true,
      (availLocs ?? 0) > 0 || (slotsUsed ?? 0) >= 1,
      (slotsUsed ?? 0) >= 1,
      (slotsUsed ?? 0) >= 1 && syncBaseline.current !== undefined && lastSynced != null && lastSynced !== syncBaseline.current,
    ];
  } else if (mode === "whatsapp") {
    steps = WA_STEPS;
    ready = waConnected !== null;
    done = [waConnected === true, waRegistered === true];
  }
  const idx = done.findIndex((d) => !d);
  const active = enabled && mode !== null && ready && idx >= 0;
  const step = active ? steps[idx] : null;

  const [rect, setRect] = useState<DOMRect | null>(null);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const stepKey = mode && idx >= 0 ? `${mode}:${idx}` : null;

  // Scroll the highlighted element into view when the step changes (mobile).
  const lastStep = useRef<string>("");
  useEffect(() => {
    if (!active || !step || !stepKey) return;
    if (stepKey !== lastStep.current) {
      const el = document.querySelector(step.sel) as HTMLElement | null;
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      lastStep.current = stepKey;
    }
  }, [active, step, stepKey]);

  const measure = useCallback(() => {
    if (!step) { setRect(null); return; }
    const el = document.querySelector(step.sel) as HTMLElement | null;
    setRect(el ? el.getBoundingClientRect() : null);
  }, [step]);

  useEffect(() => {
    if (!active) { setRect(null); return; }
    measure();
    const on = () => measure();
    window.addEventListener("resize", on);
    window.addEventListener("scroll", on, true);
    const t = setInterval(measure, 350);
    return () => {
      window.removeEventListener("resize", on);
      window.removeEventListener("scroll", on, true);
      clearInterval(t);
    };
  }, [active, measure]);

  // Clean, non-blocking guidance: NO full-screen blur or dim. A soft pulsing ring
  // marks the button to tap (only while it's on screen) and a compact card docked
  // at the bottom explains the current step and what comes next. The dashboard
  // stays fully visible and usable, and it reads well on mobile. A small ✕ hides
  // the hint for the current step; it reappears automatically when the next step
  // begins.
  if (!active || !step || !mode || dismissedKey === stepKey) return null;

  const theme = THEME[mode];
  const onScreen = rect != null && rect.width > 0 && rect.bottom > 0 && rect.top < window.innerHeight;

  // Clicking the hint card jumps straight to the action it describes: scroll the
  // target button into view and trigger it, so "what to do next" is one tap.
  const goToStep = () => {
    const el = document.querySelector(step.sel) as HTMLElement | null;
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.click();
  };

  return (
    <>
      {onScreen && (
        <div className="setup-ring" style={{
          top: rect!.top - 6, left: rect!.left - 6, width: rect!.width + 12, height: rect!.height + 12,
          outlineColor: theme.accent,
        }} />
      )}
      <div className="setup-hint" role="button" tabIndex={0} onClick={goToStep}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); goToStep(); } }}
        style={{ cursor: "pointer" }}
        title="Tap to do this step now">
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 11, fontWeight: 800, color: theme.accent, letterSpacing: ".04em", marginBottom: 3 }}>{theme.kicker}</div>
            <h3 style={{ margin: "0 0 4px", fontSize: 15 }}>{step.title}</h3>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.45, color: "#475069" }}>{step.body}</p>
            <p style={{ margin: "7px 0 0", fontSize: 12, lineHeight: 1.4, color: "#8a93a8" }}>
              <span style={{ fontWeight: 700, color: theme.accent }}>Next:</span> {step.next}
            </p>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5, marginTop: 9, fontSize: 12.5, fontWeight: 800, color: theme.accent }}>
              👉 Tap here to do this step
            </span>
          </div>
          <button type="button" onClick={(e) => { e.stopPropagation(); setDismissedKey(stepKey); }} aria-label="Hide hint"
            style={{ background: "none", border: "none", cursor: "pointer", fontSize: 15, color: "#94a0b8", lineHeight: 1, padding: 2, flex: "0 0 auto" }}>✕</button>
        </div>
        <div style={{ display: "flex", gap: 5, marginTop: 11 }}>
          {steps.map((_, k) => (
            <span key={k} style={{ height: 5, flex: 1, borderRadius: 4, background: k < idx ? "#16a34a" : k === idx ? theme.accent : "#e6e9f2" }} />
          ))}
        </div>
      </div>
    </>
  );
}
