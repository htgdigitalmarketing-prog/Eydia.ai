"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { api } from "@/lib/api";
import { getToken } from "@/lib/auth";

// Mandatory, state-driven GBP setup guide. It walks the user through connecting
// Google step by step — highlighting ONLY the button they need to tap right now
// and blurring the rest — and advances automatically as each step is completed.
// There are no Next/Skip buttons; the guide only appears once the relevant button
// is on screen (it never covers the whole screen), so the dashboard is always
// usable. It disappears once a location is connected and synced.

type Step = { sel: string; title: string; body: string };

const STEPS: Step[] = [
  { sel: '[data-tour="gbp-connect-btn"]', title: "Step 1 of 4 — Connect Google", body: "Tap the highlighted Connect Google button to link your Google Business Profile. It's free." },
  { sel: '[data-tour="gbp-sync"]', title: "Step 2 of 4 — Sync locations", body: "Tap Sync Profile to pull your business locations from Google." },
  { sel: '[data-tour="gbp-locations"]', title: "Step 3 of 4 — Select your location", body: "Open All locations and tap Connect on the business you want to manage." },
  { sel: '[data-tour="gbp-sync"]', title: "Step 4 of 4 — Sync profile", body: "Tap Sync Profile again to load your location's reviews, posts and insights." },
];

export function SetupGuide({ planFeatures, enabled }: { planFeatures: string[] | null | undefined; enabled: boolean; accountKey?: string }) {
  const pathname = usePathname();
  const needGbp = (planFeatures && planFeatures.length ? planFeatures : ["dash_gbp"]).includes("dash_gbp");
  const onGbp = pathname === "/gbp" || pathname.startsWith("/gbp/");

  const [googleConn, setGoogleConn] = useState<boolean | null>(null);
  const [slotsUsed, setSlotsUsed] = useState<number | null>(null);
  const [availLocs, setAvailLocs] = useState<number | null>(null);
  const [lastSynced, setLastSynced] = useState<string | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [dismissedIdx, setDismissedIdx] = useState<number | null>(null);
  const syncBaseline = useRef<string | null | undefined>(undefined);

  const check = useCallback(async () => {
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

  // Poll setup state only while it matters (GBP page + plan with GBP).
  useEffect(() => {
    if (!enabled || !needGbp || !onGbp) return;
    check();
    const iv = setInterval(check, 3500);
    return () => clearInterval(iv);
  }, [enabled, needGbp, onGbp, check]);

  // Baseline the synced time the moment a location is connected, so step 4
  // completes only after the user syncs again.
  useEffect(() => {
    if ((slotsUsed ?? 0) >= 1) {
      if (syncBaseline.current === undefined) syncBaseline.current = lastSynced ?? null;
    } else {
      syncBaseline.current = undefined;
    }
  }, [slotsUsed, lastSynced]);

  const ready = googleConn !== null && slotsUsed !== null;
  const done = [
    googleConn === true,
    (availLocs ?? 0) > 0 || (slotsUsed ?? 0) >= 1,
    (slotsUsed ?? 0) >= 1,
    (slotsUsed ?? 0) >= 1 && syncBaseline.current !== undefined && lastSynced != null && lastSynced !== syncBaseline.current,
  ];
  const idx = done.findIndex((d) => !d);
  const active = enabled && needGbp && onGbp && ready && idx >= 0;
  const step = idx >= 0 ? STEPS[idx] : null;

  // Scroll the highlighted element into view when the step changes (mobile).
  const lastStep = useRef<number>(-1);
  useEffect(() => {
    if (!active || !step) return;
    if (idx !== lastStep.current) {
      const el = document.querySelector(step.sel) as HTMLElement | null;
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      lastStep.current = idx;
    }
  }, [active, idx, step]);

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
  // at the bottom explains the current step. The dashboard stays fully visible and
  // usable, and it reads well on mobile. A small ✕ hides the hint for the current
  // step; it reappears automatically when the next step begins.
  if (!active || !step || dismissedIdx === idx) return null;

  const onScreen = rect != null && rect.width > 0 && rect.bottom > 0 && rect.top < window.innerHeight;

  return (
    <>
      {onScreen && (
        <div className="setup-ring" style={{
          top: rect!.top - 6, left: rect!.left - 6, width: rect!.width + 12, height: rect!.height + 12,
        }} />
      )}
      <div className="setup-hint">
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 11, fontWeight: 800, color: "#2160ef", letterSpacing: ".04em", marginBottom: 3 }}>GOOGLE SETUP</div>
            <h3 style={{ margin: "0 0 4px", fontSize: 15 }}>{step.title}</h3>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.45, color: "#475069" }}>{step.body}</p>
          </div>
          <button type="button" onClick={() => setDismissedIdx(idx)} aria-label="Hide hint"
            style={{ background: "none", border: "none", cursor: "pointer", fontSize: 15, color: "#94a0b8", lineHeight: 1, padding: 2, flex: "0 0 auto" }}>✕</button>
        </div>
        <div style={{ display: "flex", gap: 5, marginTop: 11 }}>
          {STEPS.map((_, k) => (
            <span key={k} style={{ height: 5, flex: 1, borderRadius: 4, background: k < idx ? "#16a34a" : k === idx ? "#2160ef" : "#e6e9f2" }} />
          ))}
        </div>
      </div>
    </>
  );
}
