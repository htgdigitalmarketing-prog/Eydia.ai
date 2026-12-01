"use client";

import { useCallback, useEffect, useState } from "react";

// First-time guided tour: spotlights key parts of the workspace with a short
// instruction each, dimming the rest. Shows once per browser (localStorage),
// never again after it's completed or skipped.

type Step = { selector?: string; title: string; body: string };

const STEPS: Step[] = [
  { title: "Welcome to Eydia! 👋", body: "Let's take a quick 20-second tour of your workspace. You can skip it anytime." },
  { selector: '[data-tour="sidebar"]', title: "Your menu", body: "Switch between your dashboards and tools here — Dashboard, Inbox, Chatbot, Reviews, Campaigns and more." },
  { selector: '[data-tour="credits"]', title: "AI credits", body: "Every AI action — replies, posts, images — uses credits. Check your balance here and top up whenever you need." },
  { selector: '[data-tour="profile"]', title: "Your account", body: "Your profile and team live here. You can log out from the bottom of the menu." },
  { title: "You're all set! 🚀", body: "Explore your dashboard and start automating. Need help? Open Support from the menu anytime." },
];

const KEY = "eydia_onboarded_v1";

export function OnboardingTour({ enabled }: { enabled: boolean }) {
  const [show, setShow] = useState(false);
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let done = true;
    try { done = localStorage.getItem(KEY) === "1"; } catch { done = false; }
    if (!done) {
      const t = setTimeout(() => setShow(true), 800); // let the shell mount first
      return () => clearTimeout(t);
    }
  }, [enabled]);

  const step = STEPS[i];

  const measure = useCallback(() => {
    const sel = STEPS[i]?.selector;
    if (!sel) { setRect(null); return; }
    const el = document.querySelector(sel) as HTMLElement | null;
    setRect(el ? el.getBoundingClientRect() : null);
  }, [i]);

  useEffect(() => {
    if (!show) return;
    measure();
    const on = () => measure();
    window.addEventListener("resize", on);
    window.addEventListener("scroll", on, true);
    const t = setInterval(measure, 400); // stay aligned while the layout settles
    return () => {
      window.removeEventListener("resize", on);
      window.removeEventListener("scroll", on, true);
      clearInterval(t);
    };
  }, [show, measure]);

  function finish() {
    try { localStorage.setItem(KEY, "1"); } catch { /* ignore */ }
    setShow(false);
  }
  function next() { if (i >= STEPS.length - 1) finish(); else setI((n) => n + 1); }
  function back() { setI((n) => Math.max(0, n - 1)); }

  if (!show) return null;

  const pad = 8;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const spot = rect && rect.width > 0
    ? { top: rect.top - pad, left: rect.left - pad, w: rect.width + pad * 2, h: rect.height + pad * 2 }
    : null;

  // Card placement: beside/below the spotlight, else centered on screen.
  const cardW = Math.min(360, vw - 32);
  let cardStyle: React.CSSProperties;
  if (spot) {
    const below = spot.top + spot.h + 16;
    const placeBelow = below + 190 < vh;
    const top = placeBelow ? below : Math.max(16, spot.top - 206);
    const left = Math.min(Math.max(16, spot.left), vw - cardW - 16);
    cardStyle = { position: "fixed", top, left, width: cardW };
  } else {
    cardStyle = { position: "fixed", top: "50%", left: "50%", transform: "translate(-50%,-50%)", width: cardW };
  }

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 4000 }}>
      {/* Click-blocker + dimmer (dims everything when no spotlight). */}
      <div style={{ position: "absolute", inset: 0, background: spot ? "transparent" : "rgba(15,23,42,.62)" }} />

      {/* Spotlight: a clear window over the target, the rest dimmed via box-shadow. */}
      {spot && (
        <div
          style={{
            position: "fixed", top: spot.top, left: spot.left, width: spot.w, height: spot.h,
            borderRadius: 12, boxShadow: "0 0 0 9999px rgba(15,23,42,.62)",
            outline: "3px solid #2160ef", outlineOffset: 2, transition: "all .25s ease", pointerEvents: "none",
          }}
        />
      )}

      {/* Instruction card */}
      <div style={{
        ...cardStyle, background: "#fff", color: "#0f1b2d", borderRadius: 16, padding: "18px 20px",
        boxShadow: "0 24px 60px rgba(0,0,0,.35)", border: "1px solid #e6e9f2",
      }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <span style={{ fontSize: 11, fontWeight: 800, color: "#2160ef", letterSpacing: ".04em" }}>STEP {i + 1} / {STEPS.length}</span>
          <button onClick={finish} style={{ border: "none", background: "transparent", color: "#9aa3b5", cursor: "pointer", fontSize: 13, fontWeight: 700 }}>Skip ✕</button>
        </div>
        <h3 style={{ margin: "0 0 6px", fontSize: 17 }}>{step.title}</h3>
        <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, color: "#475069" }}>{step.body}</p>

        {/* progress dots */}
        <div style={{ display: "flex", gap: 5, margin: "14px 0" }}>
          {STEPS.map((_, k) => (
            <span key={k} style={{ height: 5, flex: 1, borderRadius: 4, background: k <= i ? "#2160ef" : "#e6e9f2" }} />
          ))}
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <button onClick={back} disabled={i === 0}
            style={{ border: "1px solid #e6e9f2", background: "#fff", color: i === 0 ? "#c4cad6" : "#475069", borderRadius: 10, padding: "9px 16px", fontSize: 13.5, fontWeight: 700, cursor: i === 0 ? "default" : "pointer" }}>
            Back
          </button>
          <button onClick={next}
            style={{ border: "none", background: "linear-gradient(120deg,#2160ef,#6a22f0)", color: "#fff", borderRadius: 10, padding: "9px 20px", fontSize: 13.5, fontWeight: 800, cursor: "pointer" }}>
            {i >= STEPS.length - 1 ? "Finish" : "Next →"}
          </button>
        </div>
      </div>
    </div>
  );
}
