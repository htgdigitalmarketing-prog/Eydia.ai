"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast, toastError, confirmDialog } from "@/lib/ui";
import { PageHeader } from "@/components/PageHeader";
import { TaskOverlay } from "@/components/Preloader";
import {
  api, ApiError, GbpConnection, GbpOverview, GbpReviewItem, GbpPrivateFeedbackItem,
  GbpPostItem, GbpPhotoItem, GbpInsights, GbpHealth, GbpLocationItem, GbpOptimizeResult, BusinessSiteInfo,
  LocationAddonInfo,
} from "@/lib/api";
import { getToken } from "@/lib/auth";
import { useUser } from "@/lib/user-context";
import { getActiveLocationId, setActiveLocation } from "@/lib/activeLocation";
import { POST_THEMES } from "@/lib/postThemes";
import { setProduct } from "@/lib/product-context";

const stars = (n: number) => "★★★★★".slice(0, n) + "☆☆☆☆☆".slice(0, 5 - n);
const inr = (n: number) => "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });

/** Load the Razorpay checkout script once (resolves true when ready). */
function loadRazorpay(): Promise<boolean> {
  return new Promise((resolve) => {
    const w = window as unknown as { Razorpay?: unknown };
    if (w.Razorpay) return resolve(true);
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.body.appendChild(s);
  });
}

const TABS = [
  { k: "overview", label: "Overview", icon: "📊" },
  { k: "reviews", label: "Reviews", icon: "⭐" },
  { k: "feedback", label: "Private Feedback", icon: "📥" },
  { k: "content", label: "Posts & Photos", icon: "📝" },
  { k: "website", label: "Website", icon: "🌐" },
  { k: "insights", label: "Insights", icon: "📈" },
  { k: "health", label: "Health Score", icon: "🩺" },
];

export default function GbpPage() {
  // Freemium: viewing reviews / business data is free for everyone. Paid actions
  // (reply, post, upload, edit, optimize) are gated server-side and prompt an
  // upgrade via the global UpgradeModal.
  return <GbpDashboard />;
}

function GbpDashboard() {
  const [tab, setTab] = useState("overview");
  // Scope the app to Google Business Profile while the customer is on this
  // dashboard, so the Billing page shows ONLY GBP plans when they buy from here.
  useEffect(() => { setProduct("gbp"); }, []);
  const [overview, setOverview] = useState<GbpOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncStatus, setSyncStatus] = useState<"idle" | "syncing" | "synced" | "failed">("idle");
  // The single ACTIVE Google profile the whole dashboard (and every GBP module)
  // is focused on. Shared across pages + persisted via the activeLocation util.
  const [activeLoc, setActiveLoc] = useState<string | null>(() => getActiveLocationId());
  // True while switching the active profile → shows the full-screen loader until
  // the new profile's dashboard data has loaded.
  const [switching, setSwitching] = useState(false);

  const selectActive = useCallback((id: string) => {
    setActiveLoc((prev) => {
      if (prev !== id) setSwitching(true); // only show the loader on a real change
      return id;
    });
    // Name is filled in once the scoped overview returns (loadOverview below).
    setActiveLocation({ id, name: "" });
  }, []);

  const loadOverview = useCallback(() => {
    const token = getToken();
    if (!token) return;
    api.gbp.overview(token, activeLoc ?? undefined)
      .then((o) => {
        setOverview(o);
        // Adopt the backend's resolved active location (id + name) so switching,
        // the other tabs AND every other GBP module all agree on it.
        const resolved = o.active_location;
        if (resolved?.id) {
          if (resolved.id !== activeLoc) setActiveLoc(resolved.id);
          setActiveLocation({ id: resolved.id, name: resolved.name ?? "" });
        }
      })
      .catch((e) => setError((e as ApiError).message))
      .finally(() => setSwitching(false));
  }, [activeLoc]);
  useEffect(() => { loadOverview(); }, [loadOverview]);

  // Whether the Google account is linked — used to highlight only ONE button at a
  // time (Connect Google until linked, then Sync Profile).
  const [googleConnected, setGoogleConnected] = useState(false);
  const [connReady, setConnReady] = useState(false); // first connection check done
  // Whether the account has ever completed a sync. Persisted on the Integration
  // row (last_synced_at), so it survives reloads even when the sync returned 0
  // locations — a connected account with no GBP locations must NOT stay stuck
  // behind the "Sync" gate forever.
  const [hasSynced, setHasSynced] = useState(false);
  useEffect(() => {
    const t = getToken(); if (!t) return;
    const load = () => api.gbp.connection(t).then((c) => {
      setGoogleConnected(!!c.connected);
      if (c.last_synced_at) setHasSynced(true);
    }).catch(() => {}).finally(() => setConnReady(true));
    load();
    const iv = setInterval(load, 5000); // reflect connection soon after OAuth returns
    return () => clearInterval(iv);
  }, []);

  async function sync() {
    const token = getToken();
    if (!token) return;
    setBusy(true); setSyncStatus("syncing");
    try { const r = await api.gbp.sync(token); toast(r.message, "success"); setSyncStatus("synced"); setHasSynced(true); loadOverview(); }
    catch (e) { toastError(e as ApiError); setSyncStatus("failed"); } finally { setBusy(false); }
  }

  const locations = overview?.locations ?? [];

  // Progressive onboarding gate: a brand-new customer must first Connect Google,
  // then Sync a location. Until each step is done the dashboard below is frozen
  // (blurred + non-interactive) so the only thing to do is the highlighted step.
  const gateStage: "connect" | "sync" | null =
    (!overview || !connReady) ? null
      : !googleConnected ? "connect"
      // Clear the Sync gate once there is at least one location OR the account has
      // already synced (even if it returned 0 locations) — otherwise a connected
      // account with no Google locations is blocked forever.
      : (locations.length === 0 && !hasSynced && syncStatus !== "synced") ? "sync"
      : null;

  return (
    <div>
      {(switching || (busy && syncStatus === "syncing")) && (
        <TaskOverlay
          label={switching ? "Switching profile…" : "Syncing your Google profile…"}
          sub={switching ? "Loading this profile's dashboard" : "Pulling your locations & reviews from Google"}
        />
      )}
      <PageHeader title="Google Reviews / GBP" subtitle="Reviews, posts, photos, insights and a health score for your active Google Business Profile."
        action={overview ? <AccountsLocations overview={overview} onSelectActive={selectActive} onReload={loadOverview} onSync={sync} busy={busy} syncStatus={syncStatus} googleConnected={googleConnected} /> : undefined} />

      {error && <div className="error" style={{ marginBottom: 12 }}>{error}</div>}
      <GbpConnectBar />

      <div style={{ position: "relative" }}>
        <div
          aria-hidden={gateStage ? true : undefined}
          style={gateStage ? { filter: "blur(4px)", pointerEvents: "none", userSelect: "none", opacity: 0.55, transition: "filter .2s" } : undefined}
        >
          <div className="gbp-tabs">
            {TABS.map((t) => (
              <button key={t.k} onClick={() => setTab(t.k)} className={`gbp-tab${tab === t.k ? " active" : ""}`}>
                <span className="gbp-tab-ic">{t.icon}</span><span className="gbp-tab-label">{t.label}</span>
              </button>
            ))}
          </div>

          {tab === "overview" && <OverviewTab overview={overview} busy={busy} syncStatus={syncStatus} onSync={sync} onGoTab={setTab} onReload={loadOverview} onSelectActive={selectActive} />}
          {tab === "reviews" && <ReviewsTab overview={overview} activeLoc={activeLoc} />}
          {tab === "feedback" && <PrivateFeedbackTab overview={overview} activeLoc={activeLoc} />}
          {tab === "content" && <PostsPhotosTab locations={locations} activeLoc={activeLoc} />}
          {tab === "website" && <WebsiteTab hasLocations={locations.length > 0} activeLoc={activeLoc} />}
          {tab === "insights" && <InsightsTab locations={locations} activeLoc={activeLoc} />}
          {tab === "health" && <HealthTab />}
        </div>

        {gateStage && <OnboardingGate stage={gateStage} busy={busy} onSync={sync} />}
      </div>
    </div>
  );
}

/* Freeze-overlay shown over the dashboard until the customer finishes the current
   onboarding step (Connect Google → Sync a location). Only the highlighted step
   is actionable; everything behind is blurred. */
function OnboardingGate({ stage, busy, onSync }: { stage: "connect" | "sync"; busy: boolean; onSync: () => void }) {
  const copy = stage === "connect"
    ? { icon: "🔗", step: "Step 1", title: "Connect your Google account", body: "Tap the highlighted “Connect Google” button above to link your Google Business Profile. Your dashboard unlocks the moment you connect — it's free." }
    : { icon: "🔄", step: "Step 2", title: "Sync your business profile", body: "You're connected! Now pull your locations & reviews from Google to unlock the full dashboard." };
  return (
    <div style={{
      position: "absolute", inset: 0, zIndex: 20, display: "flex", alignItems: "flex-start", justifyContent: "center",
      padding: "36px 16px", pointerEvents: "none",
    }}>
      <div style={{
        pointerEvents: "auto", maxWidth: 440, width: "100%", textAlign: "center", background: "var(--card,#fff)",
        border: "1px solid var(--border)", borderRadius: 18, padding: "26px 24px", boxShadow: "0 18px 50px rgba(10,15,40,.18)",
      }}>
        <div style={{ fontSize: 40, marginBottom: 8 }}>{copy.icon}</div>
        <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: ".06em", color: "var(--accent)", textTransform: "uppercase" }}>{copy.step} · Locked 🔒</div>
        <h3 style={{ margin: "6px 0 8px", fontSize: 19 }}>{copy.title}</h3>
        <p className="muted" style={{ fontSize: 13.5, lineHeight: 1.5, margin: "0 0 16px" }}>{copy.body}</p>
        {stage === "sync" && (
          <button className="btn" style={{ width: "auto", padding: "11px 24px" }} disabled={busy} onClick={onSync}>
            {busy ? "⏳ Syncing…" : "🔄 Sync Profile now"}
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------------- Overview (rich dashboard) ---------------- */
/** Which tab a Business-Health tile should open when clicked. */
function healthTileTab(s: string): string | null {
  const l = s.toLowerCase();
  if (l.includes("review") || l.includes("rating") || l.includes("repl")) return "reviews";
  if (l.includes("post") || l.includes("photo")) return "content";
  if (l.includes("insight")) return "insights";
  if (l.includes("website")) return "website";
  if (l.includes("connection")) return "health";
  return null;
}

const impactColor = (p: string) =>
  p === "critical" ? { fg: "#c53030", bg: "#fdecec" }
    : p === "high" ? { fg: "#b45309", bg: "#fef3e2" }
    : p === "medium" ? { fg: "#0e7490", bg: "#e6f8fb" }
    : { fg: "var(--muted)", bg: "var(--bg)" };

function Donut({ segments, size = 140, thickness = 20, children }:
  { segments: { value: number; color: string }[]; size?: number; thickness?: number; children?: React.ReactNode }) {
  const r = (size - thickness) / 2;
  const c = size / 2;
  const circ = 2 * Math.PI * r;
  const total = segments.reduce((a, s) => a + s.value, 0);
  let offset = 0;
  return (
    <div style={{ position: "relative", width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size}>
        <circle cx={c} cy={c} r={r} fill="none" stroke="var(--border)" strokeWidth={thickness} />
        {total > 0 && segments.map((s, i) => {
          if (s.value <= 0) return null;
          const len = (s.value / total) * circ;
          const node = (
            <circle key={i} cx={c} cy={c} r={r} fill="none" stroke={s.color} strokeWidth={thickness} strokeLinecap="butt"
              strokeDasharray={`${len} ${circ - len}`} strokeDashoffset={-offset} transform={`rotate(-90 ${c} ${c})`} />
          );
          offset += len;
          return node;
        })}
      </svg>
      <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", pointerEvents: "none" }}>{children}</div>
    </div>
  );
}

function LineChart({ labels, values, color, max }:
  { labels: string[]; values: (number | null)[]; color: string; max?: number }) {
  const W = 320, H = 150, padX = 26, padY = 20;
  const hi = max ?? Math.max(1, ...values.map((v) => v ?? 0));
  const n = values.length;
  const px = (i: number) => padX + (i / Math.max(1, n - 1)) * (W - padX * 2);
  const py = (v: number) => H - padY - (v / hi) * (H - padY * 2);
  const pts = values.map((v, i) => (v == null ? null : ([px(i), py(v)] as [number, number]))).filter(Boolean) as [number, number][];
  const line = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const area = pts.length ? `${line} L${pts[pts.length - 1][0].toFixed(1)},${H - padY} L${pts[0][0].toFixed(1)},${H - padY} Z` : "";
  const gid = `g-${color.replace(/[^a-z0-9]/gi, "")}`;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: 160 }} preserveAspectRatio="none">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 0.5, 1].map((f) => (
        <line key={f} x1={padX} x2={W - padX} y1={padY + f * (H - padY * 2)} y2={padY + f * (H - padY * 2)} stroke="var(--border)" strokeWidth="1" />
      ))}
      {area && <path d={area} fill={`url(#${gid})`} />}
      {line && <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
      {pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="2.5" fill={color} />)}
      {labels.map((l, i) => (
        <text key={i} x={px(i)} y={H - 4} fontSize="9" fill="var(--muted)" textAnchor="middle">{l}</text>
      ))}
    </svg>
  );
}

function StackedBars({ labels, series, max }:
  { labels: string[]; series: { values: number[]; color: string }[]; max?: number }) {
  const totals = labels.map((_, i) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0));
  const hi = max ?? Math.max(1, ...totals);
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 150, paddingTop: 6 }}>
      {labels.map((l, i) => (
        <div key={i} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", height: "100%", justifyContent: "flex-end" }}>
          <div style={{ width: "100%", display: "flex", flexDirection: "column-reverse", flex: 1, justifyContent: "flex-start" }}>
            {series.map((s, si) => {
              const v = s.values[i] ?? 0;
              if (v <= 0) return null;
              return <div key={si} title={`${v}`} style={{ height: `${(v / hi) * 100}%`, background: s.color, minHeight: 2, borderRadius: si === series.length - 1 ? "3px 3px 0 0" : 0 }} />;
            })}
          </div>
          <span style={{ fontSize: 9, color: "var(--muted)", marginTop: 4 }}>{l}</span>
        </div>
      ))}
    </div>
  );
}

const STAR_COLORS: Record<number, string> = { 1: "#ef4444", 2: "#f97316", 3: "#f59e0b", 4: "#84cc16", 5: "#22c55e" };

/* QR Review Assistant — a single dashboard button that opens a popup to share /
   download the counter QR + review-assist link, with no detour to the automation
   page. The link comes from the active location's automation settings. */
function QrAssistButton() {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string>("");
  const [qr, setQr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  function openModal() {
    setOpen(true);
    setLoading(true);
    const token = getToken();
    if (!token) { setLoading(false); return; }
    api.gbp.automation(token, getActiveLocationId() ?? undefined)
      .then((d) => setUrl(d.assist_url || d.assist_url_preview || ""))
      .catch(() => setUrl(""))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    if (!url) { setQr(null); return; }
    let alive = true;
    import("qrcode").then((QR) => QR.toDataURL(url, { margin: 1, width: 240 })
      .then((d) => { if (alive) setQr(d); }).catch(() => setQr(null))).catch(() => setQr(null));
    return () => { alive = false; };
  }, [url]);

  function copy() {
    if (!url) return;
    navigator.clipboard?.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }).catch(() => {});
  }

  return (
    <>
      <button type="button" className="btn" onClick={openModal}
        title="QR Review Assistant — share or download the counter QR / review link"
        style={{ padding: "8px 13px", fontSize: 12.5, fontWeight: 800, width: "auto", background: "linear-gradient(135deg,#7c3aed,#4f46e5)", color: "#fff", border: "none", boxShadow: "0 6px 16px rgba(99,102,241,.3)", display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
        📱 QR Review Assistant
      </button>
      {open && (
        <div onClick={() => setOpen(false)}
          style={{ position: "fixed", inset: 0, zIndex: 4000, background: "rgba(12,16,38,.5)", backdropFilter: "blur(3px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div onClick={(e) => e.stopPropagation()}
            style={{ background: "var(--card,#fff)", borderRadius: 18, maxWidth: 460, width: "100%", padding: 22, boxShadow: "0 30px 90px rgba(10,15,40,.4)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <h3 style={{ margin: 0, fontSize: 18 }}>📱 QR Review Assistant</h3>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" style={{ background: "var(--bg)", border: "none", width: 30, height: 30, borderRadius: 9, cursor: "pointer", fontSize: 15, color: "var(--muted)" }}>✕</button>
            </div>
            <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>Print this QR at your counter or share the link — customers scan, rate, and AI drafts their Google review.</p>
            {loading ? (
              <div style={{ padding: 30, textAlign: "center", color: "var(--muted)" }}>Loading…</div>
            ) : !url ? (
              <div className="panel" style={{ background: "#fff4e5", color: "#8a5a00", fontSize: 12.5 }}>
                Add your Google review link in <strong>Business Info → Get more reviews</strong> first, then the QR will be ready to share.
              </div>
            ) : (
              <div style={{ textAlign: "center" }}>
                {qr ? <img src={qr} alt="Review QR" width={200} height={200} style={{ border: "1px solid var(--border)", borderRadius: 12, background: "#fff" }} />
                    : <div style={{ width: 200, height: 200, margin: "0 auto", border: "1px dashed var(--border)", borderRadius: 12, display: "grid", placeItems: "center", color: "var(--muted)" }}>…</div>}
                <div style={{ marginTop: 10, display: "flex", gap: 8 }}>
                  <input readOnly value={url} style={{ flex: 1, minWidth: 0 }} onFocus={(e) => e.currentTarget.select()} />
                  <button type="button" className="btn" style={{ width: "auto", flex: "0 0 auto", padding: "0 16px" }} onClick={copy}>{copied ? "✓" : "Copy"}</button>
                </div>
                <div style={{ display: "flex", gap: 10, justifyContent: "center", marginTop: 12 }}>
                  {qr && <a className="btn-mini" href={qr} download="review-qr.png" style={{ textDecoration: "none" }}>⬇ Download QR</a>}
                  <a className="btn-mini" href={url} target="_blank" rel="noreferrer" style={{ textDecoration: "none" }}>Open preview ↗</a>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/* Accounts & Locations — the active-profile switcher + connected locations, with
   an "All locations" popup (search + connect). Shown at the TOP of the dashboard;
   the rest of the dashboard shows data for the ACTIVE location only. */
function AccountsLocations({ overview, onSelectActive, onReload, onSync, busy, syncStatus, googleConnected }:
  { overview: GbpOverview; onSelectActive: (id: string) => void; onReload: () => void; onSync: () => void; busy: boolean; syncStatus: "idle" | "syncing" | "synced" | "failed"; googleConnected?: boolean }) {
  const [popup, setPopup] = useState(false);
  const [switchPopup, setSwitchPopup] = useState(false);
  const [buyOpen, setBuyOpen] = useState(false);
  const [q, setQ] = useState("");

  const allLocs = overview.locations ?? [];
  const available = overview.hidden_locations ?? [];
  const connected = allLocs.filter((l) => !l.locked);
  const limit = overview.location_limit ?? overview.max_locations ?? null;
  const used = overview.slots_used ?? overview.slots_connected ?? connected.length;
  const full = limit != null && used >= limit;
  const activeId = overview.active_location?.id ?? connected[0]?.id ?? null;
  const activeName = allLocs.find((l) => l.id === activeId)?.name ?? overview.active_location?.name ?? "—";

  // A customer can only BUY extra locations once they're on a paid plan. Until
  // then the "Buy location" button is hidden; after buying a plan we also show
  // its validity (end date / days left) next to the button.
  const user = useUser();
  const sub = user.subscription;
  const periodEndMs = sub?.current_period_end ? new Date(sub.current_period_end).getTime() : 0;
  const hasPlan = !!sub && (sub.status === "active" || sub.status === "trialing") && (!periodEndMs || periodEndMs >= Date.now());
  const daysLeft = periodEndMs ? Math.max(0, Math.ceil((periodEndMs - Date.now()) / 86_400_000)) : null;
  const planValidity = hasPlan && periodEndMs
    ? `till ${new Date(periodEndMs).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}${daysLeft != null ? ` · ${daysLeft}d left` : ""}`
    : null;

  async function connectLoc(id: string, name: string) {
    const t = getToken(); if (!t) return;
    const slotsText = limit == null ? "a location slot" : `1 of your ${limit} slots`;
    if (!(await confirmDialog({ title: "Connect this location?", message: `"${name}" will permanently occupy ${slotsText} and cannot be replaced later. If you disconnect it, the slot stays reserved for this same location only — another location can never take it.`, confirmText: "Connect location" }))) return;
    try { await api.gbp.connectLocation(t, id); onReload(); } catch (e) { toastError(e as ApiError); }
  }
  async function disconnectLoc(id: string, name: string) {
    const t = getToken(); if (!t) return;
    if (!(await confirmDialog({ title: "Disconnect this location?", message: `"${name}" will be disconnected. Its slot stays reserved for this same location — only it can reconnect, and it still counts toward your plan limit.`, confirmText: "Disconnect", danger: true }))) return;
    try { await api.gbp.disconnectLocation(t, id); onReload(); } catch (e) { toastError(e as ApiError); }
  }
  async function disconnectGoogle() {
    const t = getToken(); if (!t) return;
    if (!(await confirmDialog({ title: "Disconnect Google account?", message: "This unlinks your Google Business Profile account from Eydia and removes the locations & reviews synced from it. Your Google listing itself is NOT affected — you can reconnect anytime.", confirmText: "Disconnect Google", danger: true }))) return;
    try { await api.gbp.disconnect(t); toast("Google account disconnected.", "success"); onReload(); } catch (e) { toastError(e as ApiError); }
  }
  async function removeLoc(id: string, name: string) {
    const t = getToken(); if (!t) return;
    if (!(await confirmDialog({ message: `Permanently remove "${name}" and its reviews/posts? It won't come back on the next Sync.`, confirmText: "Remove", danger: true }))) return;
    try { await api.gbp.removeLocation(t, id); onReload(); } catch (e) { toastError(e as ApiError); }
  }

  // One row in the "All locations" popup.
  const ql = q.trim().toLowerCase();
  type Row = { id: string; name: string; reviews: number; status: "connected" | "reserved" | "available"; slot_no?: number | null; can_connect?: boolean };
  const rows: Row[] = [
    ...connected.map((l) => ({ id: l.id, name: l.name ?? "—", reviews: l.total_reviews ?? l.review_count ?? 0, status: "connected" as const, slot_no: l.slot_no })),
    ...available.map((h) => ({ id: h.id, name: h.name, reviews: h.review_count, status: (h.reserved ? "reserved" : "available") as "reserved" | "available", slot_no: h.slot_no, can_connect: h.can_connect })),
  ].filter((r) => !ql || r.name.toLowerCase().includes(ql));

  return (
    <div className="gbp-acct-bar" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
      {/* Active profile chip + an explicit Switch Profile button. */}
      {activeId && (
        <span className="gbp-active-chip" title={activeName}>● {activeName}</span>
      )}
      <button className="btn gbp-switch-btn" title="Switch active business profile"
        style={{ padding: "8px 13px", fontSize: 12.5, fontWeight: 700, width: "auto", background: "var(--card,#fff)", color: "var(--accent)", border: "1px solid var(--accent)", boxShadow: "none" }}
        onClick={() => setSwitchPopup(true)}>
        🔁 Switch Profile
      </button>
      {/* Disconnect the linked Google account (free action). Lets the user unlink
          the current Google account and connect a different one. */}
      {googleConnected && (
        <button className="btn" title="Disconnect your Google account from Eydia"
          style={{ padding: "8px 13px", fontSize: 12.5, fontWeight: 700, width: "auto", background: "var(--card,#fff)", color: "#dc2626", border: "1px solid #dc2626", boxShadow: "none" }}
          onClick={disconnectGoogle}>
          🔌 Disconnect Google
        </button>
      )}
      {/* Open the ACTIVE business on Google so the client can see their live
          listing. Built from the active location's name + address — always
          resolves to the right Google Business Profile. */}
      {activeId && (() => {
        const al = allLocs.find((l) => l.id === activeId);
        const query = encodeURIComponent([al?.name, al?.address].filter(Boolean).join(", ") || activeName);
        return (
          <a className="btn" href={`https://www.google.com/search?q=${query}`} target="_blank" rel="noopener noreferrer"
            title="View this business on Google Search (opens your live Google listing)"
            style={{ padding: "8px 13px", fontSize: 12.5, fontWeight: 700, width: "auto", background: "var(--card,#fff)", color: "#1a73e8", border: "1px solid #1a73e8", boxShadow: "none", textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 6 }}>
            🌐 View Google Profile
          </a>
        );
      })()}
      {/* QR Review Assistant — one click opens a share/download popup for the
          counter QR + review link (no need to visit the automation page). */}
      <QrAssistButton />
      {/* ONE prominent Sync button. */}
      <button
        onClick={onSync}
        disabled={busy}
        data-tour="gbp-sync"
        style={{
          display: "inline-flex", alignItems: "center", gap: 7, padding: "9px 15px", borderRadius: 11, border: "none",
          fontSize: 13, fontWeight: 800, cursor: busy ? "default" : "pointer", color: "#fff",
          background: syncStatus === "failed" ? "#dc2626" : "var(--brand-grad, var(--accent))",
          boxShadow: "0 6px 16px color-mix(in srgb, var(--accent) 28%, transparent)", opacity: busy ? 0.85 : 1,
          animation: (googleConnected && (syncStatus === "idle" || syncStatus === "failed")) ? "eydiaSyncPulse 1.8s ease-in-out infinite" : undefined,
        }}
        title="Sync the active business profile from Google"
      >
        {syncStatus === "syncing" || busy ? "⏳ Syncing…"
          : syncStatus === "synced" ? "✓ Synced"
          : syncStatus === "failed" ? "⚠ Retry sync"
          : "🔄 Sync Profile"}
      </button>
      <button className="btn" data-tour="gbp-locations" style={{ padding: "8px 13px", fontSize: 12.5, fontWeight: 700, width: "auto" }} onClick={() => { setQ(""); setPopup(true); }}>
        📋 All locations ({allLocs.length + available.length})
      </button>
      {/* "Buy location" only once the customer is on a paid plan AND their slots
          are full. Also surface the plan's validity (end date / days left). */}
      {hasPlan && planValidity && (
        <span className="gbp-active-chip" title="Your current plan validity"
          style={{ background: "#e7f7ef", color: "#0a7d47", border: "1px solid #b6e6cd" }}>
          🗓 Plan {planValidity}
        </span>
      )}
      {hasPlan && full && (
        <button className="btn gbp-buy-btn" title="Your location slots are full — buy more"
          style={{ padding: "8px 13px", fontSize: 12.5, fontWeight: 800, width: "auto", background: "linear-gradient(135deg,#16a34a,#0ea371)", color: "#fff", border: "none" }}
          onClick={() => setBuyOpen(true)}>
          🛒 Buy location
        </button>
      )}

      {/* ── All-locations popup (search + connect) ── */}
      {popup && (
        <div onClick={() => setPopup(false)} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.5)", zIndex: 5000, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "6vh 16px" }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: "var(--card, #fff)", borderRadius: 16, width: "min(680px,100%)", maxHeight: "86vh", display: "flex", flexDirection: "column", boxShadow: "0 24px 60px rgba(0,0,0,.3)" }}>
            <div style={{ padding: "16px 18px", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <div>
                <div style={{ fontSize: 16, fontWeight: 800 }}>All locations</div>
                <div className="muted" style={{ fontSize: 12 }}>Using {used} of {limit ?? "unlimited"} slots · connect a location to manage it</div>
              </div>
              <button className="btn-mini" onClick={() => setPopup(false)}>✕ Close</button>
            </div>
            <div style={{ padding: "12px 18px", borderBottom: "1px solid var(--border)" }}>
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 Search locations…"
                style={{ width: "100%", padding: "10px 12px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 14 }} />
            </div>
            <div style={{ overflowY: "auto", padding: "10px 18px 18px" }}>
              {rows.length === 0 ? (
                <p className="muted" style={{ fontSize: 13, textAlign: "center", padding: 20 }}>No locations match “{q}”.</p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                  {rows.map((r) => (
                    <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "9px 12px", border: "1px solid var(--border)", borderRadius: 10, flexWrap: "wrap", background: r.status === "connected" ? "color-mix(in srgb, var(--accent) 7%, transparent)" : "var(--bg)" }}>
                      <span style={{ fontWeight: 700, fontSize: 13.5, flex: 1, minWidth: 150, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {r.name}
                        {r.status === "connected" && <span style={{ marginLeft: 8, fontSize: 10, fontWeight: 800, padding: "1px 7px", borderRadius: 999, background: "#e7f7ef", color: "#0a7d47" }}>● Connected · Slot {r.slot_no}</span>}
                        {r.status === "reserved" && <span style={{ marginLeft: 8, fontSize: 10, fontWeight: 800, padding: "1px 7px", borderRadius: 999, background: "#fff4e5", color: "#b7791f" }}>Reserved · Slot {r.slot_no}</span>}
                      </span>
                      <span className="muted" style={{ fontSize: 11.5 }}>{r.reviews} reviews</span>
                      {r.status === "connected" ? (
                        <>
                          <button className="btn-mini" onClick={() => { onSelectActive(r.id); setPopup(false); }}>Make active</button>
                          <button className="btn-mini" onClick={() => disconnectLoc(r.id, r.name)}>Disconnect</button>
                        </>
                      ) : r.status === "reserved" ? (
                        <button className="btn-mini" style={{ color: "#fff", background: "var(--accent)", border: "none" }} onClick={() => connectLoc(r.id, r.name)}>Reconnect</button>
                      ) : (r.can_connect ?? true) ? (
                        <button className="btn-mini" style={{ color: "#fff", background: "var(--accent)", border: "none" }} onClick={() => connectLoc(r.id, r.name)}>Connect</button>
                      ) : (
                        <button className="btn-mini" style={{ color: "#fff", background: "#16a34a", border: "none" }} title="Slots full — buy more locations" onClick={() => { setPopup(false); setBuyOpen(true); }}>🛒 Buy location</button>
                      )}
                      <button className="btn-mini" title="Permanently remove" style={{ color: "#c0392b" }} onClick={() => removeLoc(r.id, r.name)}>Remove</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Switch Profile popup — pick the active connected profile ── */}
      {switchPopup && (
        <div onClick={() => setSwitchPopup(false)} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.5)", zIndex: 5000, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "8vh 16px" }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: "var(--card,#fff)", borderRadius: 16, width: "min(460px,100%)", maxHeight: "80vh", display: "flex", flexDirection: "column", boxShadow: "0 24px 60px rgba(0,0,0,.3)" }}>
            <div style={{ padding: "16px 18px", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ fontSize: 16, fontWeight: 800 }}>Switch profile</div>
              <button className="btn-mini" onClick={() => setSwitchPopup(false)}>✕ Close</button>
            </div>
            <div style={{ overflowY: "auto", padding: "12px 18px 18px", display: "flex", flexDirection: "column", gap: 8 }}>
              {connected.length === 0 ? (
                <p className="muted" style={{ fontSize: 13 }}>No connected profiles yet. Connect a location from “All locations”.</p>
              ) : connected.map((l) => {
                const isActive = l.id === activeId;
                return (
                  <button key={l.id} onClick={() => { onSelectActive(l.id); setSwitchPopup(false); }}
                    style={{ display: "flex", alignItems: "center", gap: 10, padding: "11px 13px", borderRadius: 11, cursor: "pointer", textAlign: "left",
                      border: `1.5px solid ${isActive ? "var(--accent)" : "var(--border)"}`,
                      background: isActive ? "color-mix(in srgb, var(--accent) 10%, transparent)" : "var(--bg)" }}>
                    <span style={{ fontSize: 16 }}>{isActive ? "✅" : "🏢"}</span>
                    <span style={{ flex: 1, fontWeight: 700, fontSize: 13.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.name}</span>
                    {isActive && <span style={{ fontSize: 10, fontWeight: 800, color: "var(--accent)" }}>ACTIVE</span>}
                  </button>
                );
              })}
              <button className="btn-mini" style={{ marginTop: 4 }} onClick={() => { setSwitchPopup(false); setQ(""); setPopup(true); }}>📋 Manage all locations</button>
            </div>
          </div>
        </div>
      )}

      {buyOpen && <BuyLocationModal onClose={() => setBuyOpen(false)} onPurchased={() => { setBuyOpen(false); onReload(); }} />}
    </div>
  );
}

/* Buy extra GBP location slots — one-time Razorpay purchase at the Super-Admin
   per-location price. On success the tenant's location limit is raised, so the
   client can connect more Google locations. */
function BuyLocationModal({ onClose, onPurchased }: { onClose: () => void; onPurchased: () => void }) {
  const user = useUser();
  const [info, setInfo] = useState<LocationAddonInfo | null>(null);
  const [qty, setQty] = useState(1);
  const [loading, setLoading] = useState(true);
  const [buying, setBuying] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    const t = getToken(); if (!t) return;
    api.gbp.addonInfo(t).then(setInfo).catch((e) => setErr((e as ApiError).message)).finally(() => setLoading(false));
  }, []);

  const price = info?.price ?? 0;
  const months = info?.months ?? 1;
  const monthly = info?.monthly_price ?? price;
  const total = price * qty;

  async function buy() {
    const t = getToken(); if (!t) return;
    setBuying(true); setErr(null);
    try {
      const order = await api.gbp.orderAddon(t, qty);
      const ready = await loadRazorpay();
      if (!ready) { setErr("Could not load the payment gateway. Please try again."); setBuying(false); return; }
      const RazorpayCtor = (window as unknown as { Razorpay: new (o: unknown) => { open: () => void } }).Razorpay;
      const rzp = new RazorpayCtor({
        key: order.key_id, amount: order.amount, currency: order.currency, order_id: order.order_id,
        name: "Eydia.ai", description: `${qty} extra Google location${qty === 1 ? "" : "s"}`,
        prefill: { name: user.tenant?.company_name ?? user.name, email: user.email },
        theme: { color: "#16a34a" },
        handler: async (resp: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => {
          try {
            const v = await api.gbp.confirmAddon(t, {
              razorpay_order_id: resp.razorpay_order_id,
              razorpay_payment_id: resp.razorpay_payment_id,
              razorpay_signature: resp.razorpay_signature,
            });
            setDone(v.message);
            toast(v.message, "success");
            setTimeout(onPurchased, 1200);
          } catch (e) { setErr((e as ApiError).message); } finally { setBuying(false); }
        },
        modal: { ondismiss: () => setBuying(false) },
      });
      rzp.open();
    } catch (e) { setErr((e as ApiError).message); setBuying(false); }
  }

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.5)", zIndex: 6100, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "8vh 16px" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "var(--card,#fff)", borderRadius: 16, width: "min(440px,100%)", boxShadow: "0 24px 60px rgba(0,0,0,.3)", overflow: "hidden" }}>
        <div style={{ padding: "16px 18px", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontSize: 16, fontWeight: 800 }}>🛒 Buy more locations</div>
          <button className="btn-mini" onClick={onClose}>✕ Close</button>
        </div>
        <div style={{ padding: "18px" }}>
          {loading ? (
            <p className="muted" style={{ fontSize: 13 }}>Loading price…</p>
          ) : done ? (
            <div style={{ textAlign: "center", padding: "10px 0" }}>
              <div style={{ fontSize: 34 }}>✅</div>
              <p style={{ fontWeight: 700, marginTop: 8 }}>{done}</p>
            </div>
          ) : !info?.configured ? (
            <p className="muted" style={{ fontSize: 13.5 }}>
              Extra locations aren&apos;t available to buy right now. Please contact support to increase your location limit.
            </p>
          ) : (
            <>
              <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
                You&apos;re using <strong style={{ color: "var(--text)" }}>{info.used}</strong>{info.limit != null ? ` of ${info.limit}` : ""} location slots.
                Buy more to connect additional Google Business Profiles.
                {months > 1
                  ? ` Priced for the ${months} month${months === 1 ? "" : "s"} left on your plan, so it lines up with your plan's expiry.`
                  : " One-time payment for the current plan period."}
              </p>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, margin: "14px 0", padding: "12px 14px", border: "1px solid var(--border)", borderRadius: 12 }}>
                <span style={{ fontWeight: 700, fontSize: 14 }}>How many locations?</span>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <button className="btn-mini" style={{ width: 32, height: 32, fontSize: 18, padding: 0 }} disabled={qty <= 1} onClick={() => setQty((q) => Math.max(1, q - 1))}>−</button>
                  <span style={{ minWidth: 28, textAlign: "center", fontWeight: 800, fontSize: 18 }}>{qty}</span>
                  <button className="btn-mini" style={{ width: 32, height: 32, fontSize: 18, padding: 0 }} disabled={qty >= 100} onClick={() => setQty((q) => Math.min(100, q + 1))}>+</button>
                </div>
              </div>
              {months > 1 && (
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginBottom: 2 }}>
                  <span className="muted">{inr(monthly)}/mo × {months} month{months === 1 ? "" : "s"}</span>
                  <span className="muted">= {inr(price)} per location</span>
                </div>
              )}
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13.5, marginBottom: 4 }}>
                <span className="muted">{inr(price)} × {qty} location{qty === 1 ? "" : "s"}</span>
                <span className="muted">incl. {info.gst_rate}% GST</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", fontWeight: 800, fontSize: 20, marginBottom: 14 }}>
                <span>Total</span><span>{inr(total)}</span>
              </div>
              {err && <div className="error" style={{ marginBottom: 10 }}>{err}</div>}
              <button className="btn" style={{ width: "100%", background: "linear-gradient(135deg,#16a34a,#0ea371)", boxShadow: "none" }}
                disabled={buying} onClick={buy}>
                {buying ? "Opening payment…" : `Pay ${inr(total)} & add ${qty} location${qty === 1 ? "" : "s"}`}
              </button>
              <p className="muted" style={{ fontSize: 11.5, marginTop: 10, textAlign: "center" }}>Secure payment by Razorpay (card / UPI / netbanking). Your limit updates instantly on success.</p>
            </>
          )}
          {err && !info?.configured && <div className="error" style={{ marginTop: 10 }}>{err}</div>}
        </div>
      </div>
    </div>
  );
}

function OverviewTab({ overview, busy, syncStatus, onSync, onGoTab, onReload, onSelectActive }:
  { overview: GbpOverview | null; busy: boolean; syncStatus: "idle" | "syncing" | "synced" | "failed"; onSync: () => void; onGoTab: (k: string) => void; onReload: () => void; onSelectActive: (id: string) => void }) {
  if (!overview) return <div className="panel" style={{ padding: 28, textAlign: "center" }}><span className="muted">Loading your dashboard…</span></div>;

  const s = overview.stats;
  const sum = overview.summary;
  const health = overview.health;
  const charts = overview.charts;
  const recent = overview.recent_reviews ?? [];
  const total = s.total_reviews;
  const avg = s.average_rating;
  const replied = charts?.replied ?? s.replied ?? 0;
  const unreplied = charts?.unreplied ?? s.unreplied;
  const replyPct = total ? Math.round((replied / total) * 100) : 0;
  const dist = charts?.star_dist ?? s.rating_distribution ?? {};
  const score = health?.score ?? 0;
  const scoreColor = score >= 75 ? "#22c55e" : score >= 50 ? "#f59e0b" : "#ef4444";
  const scoreLabel = health?.grade ?? (score >= 75 ? "Healthy" : score >= 50 ? "Needs work" : "Critical");

  const hour = new Date().getHours();
  const greet = hour < 12 ? "Morning" : hour < 17 ? "Afternoon" : "Evening";
  const synced = sum?.last_synced_at ? new Date(sum.last_synced_at).toLocaleDateString() : null;

  const moduleCards = [
    { label: "Reviews", icon: "⭐", color: "#f59e0b", value: total, sub: `${avg.toFixed(1)}★ avg`, go: "reviews" },
    { label: "Google Posts", icon: "📝", color: "#4c57d8", value: sum?.posts ?? 0, sub: "content published", go: "posts" },
    { label: "Photos", icon: "📷", color: "#ec4899", value: sum?.photos ?? 0, sub: "uploaded", go: "photos" },
    { label: "Social Media", icon: "💬", color: "#8b5cf6", value: sum?.social ?? 0, sub: "across platforms", go: null },
    { label: "Leads", icon: "🎯", color: "#22c55e", value: sum?.leads ?? 0, sub: `${sum?.leads_converted ?? 0} converted`, go: null },
    { label: "Insights", icon: "📊", color: "#38bdf8", value: s.locations, sub: "performance data", go: "insights" },
  ];

  return (
    <div className="gbp-dash">
      {/* Hero */}
      <div className="gbp-hero">
        <div>
          <div className="gbp-hero-title">Good {greet} 👋</div>
          <div className="gbp-hero-sub">
            {new Date().toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" })}
            {sum?.plan ? ` · ${sum.plan} plan` : ""}
            {total > 0 ? <> · <span className="gbp-live">● Live</span> Google Business Profile{synced ? ` · synced ${synced}` : ""}</> : " · Connect Google for live data"}
          </div>
        </div>
        <button className="gbp-hero-btn" disabled={busy} onClick={onSync}>⟳ {busy ? "Syncing…" : "Sync Live Data"}</button>
      </div>

      {/* Business health cockpit */}
      <div className="gbp-cockpit">
        <div style={{ textAlign: "center" }}>
          <Donut size={120} thickness={11} segments={[{ value: score, color: scoreColor }, { value: 100 - score, color: "var(--border)" }]}>
            <div style={{ fontSize: 32, fontWeight: 800, color: scoreColor, lineHeight: 1 }}>{score}</div>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".04em", color: "var(--muted)", marginTop: 2 }}>{scoreLabel}</div>
          </Donut>
          <div style={{ fontWeight: 800, fontSize: 16, marginTop: 10 }}>Business Health</div>
          <div className="muted" style={{ fontSize: 11.5, marginTop: 2, maxWidth: 190 }}>Reflects reviews, posts, photos, replies &amp; connections</div>
        </div>
        <div className="gbp-sub-grid">
          {(health?.sub_scores ?? []).map((sub) => {
            const pill = sub.score >= 70 ? { fg: "#0a7d47", bg: "#e7f7ef" } : sub.score >= 40 ? { fg: "#b45309", bg: "#fef3e2" } : { fg: "#c53030", bg: "#fdecec" };
            const go = healthTileTab(`${sub.key} ${sub.label}`);
            return (
              <div key={sub.key} className="gbp-sub-tile"
                onClick={go ? () => onGoTab(go) : undefined}
                style={{ cursor: go ? "pointer" : "default" }}
                title={go ? "Open" : undefined}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
                  <span style={{ fontSize: 14 }}>{sub.icon}</span>
                  <span style={{ fontSize: 12, fontWeight: 700, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sub.label}</span>
                  <span style={{ fontSize: 10.5, fontWeight: 700, padding: "2px 8px", borderRadius: 999, color: pill.fg, background: pill.bg }}>{sub.score}%</span>
                </div>
                <div style={{ height: 5, borderRadius: 4, background: "var(--border)", overflow: "hidden", marginBottom: 6 }}>
                  <div style={{ height: "100%", width: `${Math.min(100, sub.score)}%`, background: sub.color ?? "var(--accent)", borderRadius: 4 }} />
                </div>
                <div className="muted" style={{ fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sub.detail}</div>
                {go && <div style={{ fontSize: 10.5, fontWeight: 700, color: "var(--accent)", marginTop: 6 }}>Open →</div>}
              </div>
            );
          })}
        </div>
      </div>

      {/* What to do next */}
      {health?.actions && health.actions.length > 0 && (
        <div className="panel">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
            <div>
              <h2 style={{ fontSize: 17, margin: 0 }}>What to Do Next</h2>
              <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>Prioritized actions to grow your business health score</div>
            </div>
            <button className="btn-mini" onClick={() => onGoTab("health")}>⚡ One-Click Optimize</button>
          </div>
          <div style={{ display: "grid", gap: 6 }}>
            {health.actions.map((a, i) => {
              const ic = impactColor(a.priority);
              return (
                <div key={i} className="gbp-dn-row">
                  <span className="gbp-dn-rank">{i + 1}</span>
                  <span style={{ fontSize: 18, flexShrink: 0 }}>{a.icon ?? "•"}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 700 }}>{a.title ?? a.text}</div>
                    {a.why && <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>{a.why}</div>}
                  </div>
                  <span style={{ fontSize: 10.5, fontWeight: 700, padding: "3px 10px", borderRadius: 999, color: ic.fg, background: ic.bg, whiteSpace: "nowrap", flexShrink: 0, textTransform: "capitalize" }}>{a.priority}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Module summary cards */}
      <div className="gbp-modules">
        {moduleCards.map((m) => (
          <div key={m.label} className="gbp-module-card" onClick={m.go ? () => onGoTab(m.go!) : undefined} style={{ cursor: m.go ? "pointer" : "default" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 10 }}>
              <span style={{ width: 28, height: 28, borderRadius: 8, display: "grid", placeItems: "center", fontSize: 14, background: `${m.color}22`, color: m.color }}>{m.icon}</span>
              <span style={{ fontSize: 11, fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: ".03em" }}>{m.label}</span>
            </div>
            <div style={{ fontSize: 19, fontWeight: 800, lineHeight: 1 }}>{m.value}</div>
            <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>{m.sub}</div>
            {m.go && <div style={{ fontSize: 11, fontWeight: 700, color: "var(--accent)", marginTop: 8 }}>Open →</div>}
          </div>
        ))}
      </div>

      {/* KPI cards */}
      <div className="gbp-kpis">
        <Kpi icon="🏢" grad="linear-gradient(135deg,#4c57d8,#6b8afd)" label="Business Accounts" value={1} sub="Google My Business" />
        <Kpi icon="📍" grad="linear-gradient(135deg,#22c55e,#4ade80)" label="Business Locations" value={s.locations} sub="Active locations" />
        <Kpi icon="⭐" grad="linear-gradient(135deg,#f59e0b,#fbbf24)" label="Total Reviews" value={total} sub={`Avg ${avg.toFixed(1)} / 5`} />
        <Kpi icon="⚡" grad="linear-gradient(135deg,#8b5cf6,#a78bfa)" label="AI Credits" value={(sum?.credit_balance ?? 0).toLocaleString("en-IN")} sub="Available for AI" valueColor="#8b5cf6" />
      </div>

      {/* Analytics row 1: rating · directory · replies */}
      <div className="gbp-grid-3">
        <div className="panel">
          <h2 style={{ fontSize: 15 }}>Average Rating and Breakdown</h2>
          <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
            <Donut size={112} thickness={14} segments={[{ value: avg, color: "#4c57d8" }, { value: Math.max(0, 5 - avg), color: "var(--border)" }]}>
              <div style={{ fontSize: 22, fontWeight: 800 }}>{avg.toFixed(2)}</div>
              <div className="muted" style={{ fontSize: 11 }}>{total} Reviews</div>
            </Donut>
            <div style={{ flex: 1, minWidth: 140, display: "grid", gap: 7 }}>
              {[5, 4, 3, 2, 1].map((star) => {
                const cnt = dist[star] ?? 0;
                const pct = total ? Math.round((cnt / total) * 100) : 0;
                return (
                  <div key={star} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                    <span style={{ width: 28, fontWeight: 600 }}>{star} <span style={{ color: "#f59e0b" }}>★</span></span>
                    <div style={{ flex: 1, height: 8, background: "var(--bg)", borderRadius: 6, overflow: "hidden" }}>
                      <div style={{ width: `${pct}%`, height: "100%", background: "var(--brand-grad)", borderRadius: 6 }} />
                    </div>
                    <span style={{ fontSize: 11.5, fontWeight: 600, whiteSpace: "nowrap" }}>{cnt} <span className="muted" style={{ fontWeight: 500 }}>({pct}%)</span></span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="panel">
          <h2 style={{ fontSize: 15 }}>Reviews by Directory</h2>
          <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
            <Donut size={112} thickness={14} segments={[
              { value: charts?.directory.Google ?? total, color: "#4c57d8" },
              { value: charts?.directory.Facebook ?? 0, color: "#f59e0b" },
              { value: charts?.directory.Others ?? 0, color: "#ef4444" },
            ]}>
              <div style={{ fontSize: 21, fontWeight: 800 }}>{total}</div>
              <div className="muted" style={{ fontSize: 11 }}>Total</div>
            </Donut>
            <div style={{ flex: 1, minWidth: 120, display: "grid", gap: 10 }}>
              <Legend color="#4c57d8" label="Google" value={charts?.directory.Google ?? total} />
              <Legend color="#f59e0b" label="Facebook" value={charts?.directory.Facebook ?? 0} />
              <Legend color="#ef4444" label="Others" value={charts?.directory.Others ?? 0} />
            </div>
          </div>
        </div>

        <div className="panel">
          <h2 style={{ fontSize: 15 }}>Replies and Breakdown</h2>
          <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
            <Donut size={112} thickness={14} segments={[{ value: replied, color: "#4c57d8" }, { value: unreplied, color: "#c7d0e8" }]}>
              <div style={{ fontSize: 21, fontWeight: 800 }}>{replyPct}%</div>
              <div className="muted" style={{ fontSize: 11 }}>Replied</div>
            </Donut>
            <div style={{ flex: 1, minWidth: 120, display: "grid", gap: 10 }}>
              <Legend color="#4c57d8" label="Replied" value={replied} />
              <Legend color="#c7d0e8" label="Unreplied" value={unreplied} />
            </div>
          </div>
        </div>
      </div>

      {/* Analytics row 2: response time · breakdown · trend */}
      {charts && (
        <div className="gbp-grid-3">
          <div className="panel">
            <h2 style={{ fontSize: 15 }}>Response Time on Avg</h2>
            <div style={{ fontSize: 22, fontWeight: 800, marginBottom: 6 }}>{charts.avg_response || "—"} <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>days avg</span></div>
            <LineChart labels={charts.trend_labels} values={charts.trend_resp} color="#4c57d8" />
          </div>
          <div className="panel">
            <h2 style={{ fontSize: 15 }}>Ratings &amp; Reviews Breakdown</h2>
            <div style={{ fontSize: 22, fontWeight: 800, marginBottom: 6 }}>{total} <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>total reviews</span></div>
            <StackedBars labels={charts.trend_labels} series={[5, 4, 3, 2, 1].map((st) => ({ values: charts.breakdown[st] ?? [], color: STAR_COLORS[st] }))} />
          </div>
          <div className="panel">
            <h2 style={{ fontSize: 15 }}>Avg Rating Trend</h2>
            <div style={{ fontSize: 22, fontWeight: 800, marginBottom: 6 }}>{avg.toFixed(1)} <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>current avg</span></div>
            <LineChart labels={charts.trend_labels} values={charts.trend_avg} color="#8b5cf6" max={5} />
          </div>
        </div>
      )}

      {/* Recent reviews + quick actions */}
      <div className="gbp-grid-2">
        <div className="panel" style={{ padding: 0, overflow: "hidden" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 18px", borderBottom: "1px solid var(--border)" }}>
            <h2 style={{ fontSize: 15, margin: 0 }}>Recent Reviews</h2>
            <button className="btn-mini" onClick={() => onGoTab("reviews")}>All →</button>
          </div>
          {recent.length === 0 ? (
            <div style={{ padding: 24, textAlign: "center" }}><span className="muted">No reviews yet. Sync your Google Business Profile.</span></div>
          ) : recent.map((r, i) => (
            <div key={r.id} style={{ display: "flex", gap: 10, padding: "12px 18px", borderTop: i ? "1px solid var(--border)" : "none" }}>
              <div style={{ width: 34, height: 34, borderRadius: "50%", flexShrink: 0, display: "grid", placeItems: "center", fontSize: 12, fontWeight: 700,
                background: r.rating >= 4 ? "#e7f7ef" : r.rating >= 3 ? "#fef3e2" : "#fdecec", color: r.rating >= 4 ? "#0a7d47" : r.rating >= 3 ? "#b45309" : "#c53030" }}>
                {(r.author_name ?? "?").slice(0, 1).toUpperCase()}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <strong style={{ fontSize: 13 }}>{r.author_name ?? "Anonymous"}</strong>
                  <span className="muted" style={{ fontSize: 11 }}>{r.reviewed_at ? new Date(r.reviewed_at).toLocaleDateString() : ""}</span>
                </div>
                <div style={{ fontSize: 12, color: "#f59e0b", marginTop: 2 }}>{stars(r.rating)} <span className="muted">{r.rating}/5</span></div>
                {r.comment && <div className="muted" style={{ fontSize: 12.5, marginTop: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.comment}</div>}
              </div>
            </div>
          ))}
        </div>
        <div style={{ display: "grid", gap: 12, alignContent: "start" }}>
          <QuickAction icon="⚡" grad="linear-gradient(135deg,#f59e0b,#fbbf24)" title="One-Click Optimize" sub="AI handles pending tasks" onClick={() => onGoTab("health")} />
          <QuickAction icon="🩺" grad="linear-gradient(135deg,#8b5cf6,#a78bfa)" title="Health Score" sub="Score profile health" onClick={() => onGoTab("health")} />
          <QuickAction icon="📝" grad="linear-gradient(135deg,#22c55e,#4ade80)" title="Google Posts" sub="Manage posts & photos" onClick={() => onGoTab("posts")} />
          <QuickAction icon="📈" grad="linear-gradient(135deg,#4c57d8,#6b8afd)" title="Insights" sub="See performance data" onClick={() => onGoTab("insights")} />
        </div>
      </div>
    </div>
  );
}

function Kpi({ icon, grad, label, value, sub, valueColor }:
  { icon: string; grad: string; label: string; value: React.ReactNode; sub: string; valueColor?: string }) {
  return (
    <div className="panel" style={{ padding: "16px 18px" }}>
      <div style={{ width: 42, height: 42, borderRadius: 12, display: "grid", placeItems: "center", color: "#fff", fontSize: 18, background: grad, marginBottom: 12 }}>{icon}</div>
      <div style={{ fontSize: 11.5, fontWeight: 600, textTransform: "uppercase", letterSpacing: ".03em", color: "var(--muted)" }}>{label}</div>
      <div style={{ fontSize: 23, fontWeight: 800, lineHeight: 1, marginTop: 5, color: valueColor }}>{value}</div>
      <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{sub}</div>
    </div>
  );
}

function Legend({ color, label, value }: { color: string; label: string; value: number }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--muted)" }}>
      <span style={{ width: 10, height: 10, borderRadius: "50%", background: color, flexShrink: 0 }} />
      {label} <b style={{ marginLeft: "auto", color: "var(--text)" }}>{value}</b>
    </div>
  );
}

function QuickAction({ icon, grad, title, sub, onClick }: { icon: string; grad: string; title: string; sub: string; onClick: () => void }) {
  return (
    <div className="gbp-quick" onClick={onClick}>
      <div style={{ width: 38, height: 38, borderRadius: 11, display: "grid", placeItems: "center", color: "#fff", fontSize: 18, background: grad, flexShrink: 0 }}>{icon}</div>
      <div><div style={{ fontWeight: 700, fontSize: 14 }}>{title}</div><div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{sub}</div></div>
    </div>
  );
}

/* ---------------- Private Feedback (1–3★ from QR) ---------------- */
function PrivateFeedbackTab({ overview, activeLoc }: { overview: GbpOverview | null; activeLoc: string | null }) {
  const [feedback, setFeedback] = useState<GbpPrivateFeedbackItem[]>([]);
  const [loading, setLoading] = useState(true);
  const loc = activeLoc ?? overview?.active_location?.id;

  useEffect(() => {
    const token = getToken();
    if (!token) return;
    setLoading(true);
    api.gbp.privateFeedback(token, loc ?? undefined)
      .then((res) => setFeedback(res.feedback))
      .catch(() => { /* non-critical */ })
      .finally(() => setLoading(false));
  }, [loc]);

  return (
    <div className="panel" style={{ borderLeft: "4px solid #f59e0b" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <h3 style={{ margin: 0, fontSize: 17 }}>📥 Private Feedback (1–3★)</h3>
        <span style={{ background: "#fff4e5", color: "#8a5a00", borderRadius: 999, padding: "2px 10px", fontSize: 11.5, fontWeight: 700 }}>{feedback.length}</span>
      </div>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        Low ratings (1, 2 or 3★) from your QR Review Assistant land here. They are kept <strong>private</strong> for you and are <strong>not</strong> posted on Google — reach out to the customer and make it right.
      </p>
      {loading ? (
        <div style={{ padding: "18px 0", textAlign: "center", color: "var(--muted,#8a93a6)", fontSize: 13 }}>Loading…</div>
      ) : feedback.length === 0 ? (
        <div style={{ border: "1px dashed var(--border)", borderRadius: 12, padding: "20px 14px", textAlign: "center", color: "var(--muted,#8a93a6)", fontSize: 13 }}>
          No private feedback yet. When a customer rates 1, 2 or 3 stars on your QR review page, it will show up here (and not on Google).
        </div>
      ) : (
        <div style={{ display: "grid", gap: 10, marginTop: 6 }}>
          {feedback.map((f) => (
            <div key={f.id} style={{ border: "1px solid var(--border)", borderRadius: 12, padding: "12px 14px", background: "var(--card,#fff)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <span style={{ color: "#f5b301", fontSize: 16, letterSpacing: 1 }}>
                  {"★".repeat(f.rating)}<span style={{ color: "#d8dbe6" }}>{"★".repeat(5 - f.rating)}</span>
                </span>
                <span className="muted" style={{ fontSize: 11.5 }}>
                  {f.author_name ? `${f.author_name} · ` : ""}{f.created_at ? new Date(f.created_at).toLocaleDateString() : ""}
                </span>
              </div>
              {f.comment && <p style={{ margin: "7px 0 0", fontSize: 14, color: "var(--ink,#1a2230)" }}>{f.comment}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------------- Reviews ---------------- */
function ReviewsTab({ overview, activeLoc }: { overview: GbpOverview | null; activeLoc: string | null }) {
  const [reviews, setReviews] = useState<GbpReviewItem[]>([]);
  const [filter, setFilter] = useState<{ unreplied: boolean; rating: number }>({ unreplied: false, rating: 0 });
  const [replyTo, setReplyTo] = useState<GbpReviewItem | null>(null);
  const [autoSuggest, setAutoSuggest] = useState(false);
  // Show only the ACTIVE location's reviews (resolved by the backend).
  const loc = activeLoc ?? overview?.active_location?.id;

  const loadReviews = useCallback(async () => {
    const token = getToken();
    if (!token) return;
    try {
      const res = await api.gbp.reviews(token, { location: loc, unreplied: filter.unreplied || undefined, rating: filter.rating || undefined });
      setReviews(res.reviews);
    } catch { /* surfaced elsewhere */ }
  }, [filter, loc]);
  useEffect(() => { loadReviews(); }, [loadReviews]);

  const s = overview?.stats;
  const dist = s?.rating_distribution ?? {};
  const maxDist = Math.max(1, ...Object.values(dist));

  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px,1fr))", gap: 12, marginBottom: 18 }}>
        <Stat label="Average rating" value={`${s?.average_rating ?? 0} ★`} icon="⭐" bg="#fff4e6" />
        <Stat label="Total reviews" value={s?.total_reviews ?? 0} icon="💬" bg="#eef3ff" />
        <Stat label="Locations" value={s?.locations ?? 0} icon="📍" bg="#e9faf1" />
        <Stat label="Unreplied" value={s?.unreplied ?? 0} icon="✍️" bg="#fdecec" />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) 300px", gap: 16, alignItems: "start" }}>
        <div>
          <div className="panel" style={{ padding: 12, marginBottom: 14, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
              <input type="checkbox" checked={filter.unreplied} onChange={(e) => setFilter((f) => ({ ...f, unreplied: e.target.checked }))} /> Unreplied only
            </label>
            <select value={filter.rating} onChange={(e) => setFilter((f) => ({ ...f, rating: Number(e.target.value) }))}
              style={{ padding: "8px 10px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 13 }}>
              <option value={0}>All ratings</option>
              {[5, 4, 3, 2, 1].map((r) => <option key={r} value={r}>{r} star{r > 1 ? "s" : ""}</option>)}
            </select>
          </div>
          <div style={{ display: "grid", gap: 10 }}>
            {reviews.map((r) => (
              <div key={r.id} className="panel" style={{ padding: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                  <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                    <div style={{ width: 38, height: 38, borderRadius: "50%", background: "var(--bg)", display: "grid", placeItems: "center", fontWeight: 700 }}>
                      {(r.author_name ?? "?").slice(0, 1).toUpperCase()}
                    </div>
                    <div>
                      <strong style={{ fontSize: 14 }}>{r.author_name ?? "Anonymous"}</strong>
                      <div style={{ fontSize: 13, color: "#f6a609", letterSpacing: 1 }}>{stars(r.rating)}</div>
                    </div>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                    <span className="muted" style={{ fontSize: 12 }}>{r.location?.name}</span>
                    <SentimentChip s={r.sentiment} />
                  </div>
                </div>
                {r.comment && <p style={{ margin: "10px 0 0", fontSize: 14 }}>{r.comment}</p>}
                {r.reply ? (
                  <div style={{ marginTop: 10, background: "var(--bg)", borderRadius: 10, padding: "10px 12px", borderLeft: "3px solid var(--green)" }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: "var(--green)", marginBottom: 2 }}>Your reply</div>
                    <div style={{ fontSize: 13.5 }}>{r.reply}</div>
                  </div>
                ) : (
                  <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
                    <button className="btn-mini" onClick={() => { setAutoSuggest(false); setReplyTo(r); }}>Reply</button>
                    <button className="btn-mini" onClick={() => { setAutoSuggest(true); setReplyTo(r); }}>✨ AI reply</button>
                  </div>
                )}
              </div>
            ))}
            {reviews.length === 0 && <div className="panel" style={{ padding: 28, textAlign: "center" }}><span className="muted">No reviews match. Sync your Google Business Profile to pull reviews.</span></div>}
          </div>
        </div>

        <div style={{ display: "grid", gap: 16 }}>
          <div className="panel">
            <h2 style={{ fontSize: 15 }}>Rating breakdown</h2>
            {[5, 4, 3, 2, 1].map((r) => (
              <div key={r} style={{ display: "flex", alignItems: "center", gap: 8, margin: "6px 0" }}>
                <span style={{ fontSize: 12, width: 28 }}>{r} ★</span>
                <div style={{ flex: 1, height: 8, background: "var(--bg)", borderRadius: 999 }}>
                  <div style={{ width: `${((dist[r] ?? 0) / maxDist) * 100}%`, height: "100%", background: "#f6a609", borderRadius: 999 }} />
                </div>
                <span className="muted" style={{ fontSize: 12, width: 20, textAlign: "right" }}>{dist[r] ?? 0}</span>
              </div>
            ))}
          </div>
          <div className="panel">
            <h2 style={{ fontSize: 15 }}>Locations</h2>
            {(overview?.locations ?? []).map((l) => (
              <div key={l.id} style={{ padding: "10px 0", borderTop: "1px solid var(--border)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <strong style={{ fontSize: 13.5 }}>{l.name}</strong>
                  {l.is_verified && <span style={{ fontSize: 10, color: "#0a7d47" }}>✔ Verified</span>}
                </div>
                <div className="muted" style={{ fontSize: 12 }}>{l.address}</div>
                <div style={{ fontSize: 12.5, marginTop: 2 }}><span style={{ color: "#f6a609" }}>{l.rating} ★</span> · {l.review_count} reviews</div>
              </div>
            ))}
            {(overview?.locations?.length ?? 0) === 0 && <p className="muted" style={{ fontSize: 13 }}>No locations connected yet.</p>}
          </div>
        </div>
      </div>

      {replyTo && <ReplyModal review={replyTo} autoSuggest={autoSuggest} onClose={() => setReplyTo(null)} onReplied={() => { setReplyTo(null); loadReviews(); }} />}
    </>
  );
}

/* ---------------- Posts & Photos ---------------- */
const StatusBadge = ({ s }: { s: string }) => {
  const c = s === "PUBLISHED" ? { bg: "#e7f7ef", fg: "#0a7d47" }
    : s === "FAILED" ? { bg: "#fdecec", fg: "#c53030" }
    : s === "SCHEDULED" ? { bg: "#fef3e2", fg: "#b45309" }
    : { bg: "#eef0ff", fg: "var(--accent-dark)" };
  return <span style={{ background: c.bg, color: c.fg, fontSize: 11, fontWeight: 700, padding: "2px 9px", borderRadius: 999 }}>{s}</span>;
};

function LocationPicker({ locations, value, onChange }: { locations: GbpLocationItem[]; value: string; onChange: (v: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={{ padding: "9px 11px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 13 }}>
      {locations.length === 0 && <option value="">No locations — sync first</option>}
      {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
    </select>
  );
}

const PHOTO_CATEGORIES = [
  { v: "ADDITIONAL", label: "General", icon: "🏷️" },
  { v: "EXTERIOR", label: "Exterior", icon: "🏢" },
  { v: "INTERIOR", label: "Interior", icon: "🛋️" },
  { v: "PRODUCT", label: "Product", icon: "📦" },
  { v: "FOOD_AND_DRINK", label: "Food", icon: "🍽️" },
  { v: "TEAMS", label: "Team", icon: "👥" },
];
const POST_TABS = [
  { v: "STANDARD", label: "Update" },
  { v: "OFFER", label: "Offer" },
  { v: "EVENT", label: "Event" },
];

/* Drag & drop / browse image upload, with an Image URL fallback. */
function ImageDrop({ value, onChange }: { value: string; onChange: (url: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const upload = useCallback(async (file: File) => {
    const t = getToken(); if (!t) return;
    setBusy(true); setErr(null);
    try { const r = await api.gbp.uploadImage(t, file); onChange(r.url); }
    catch (e) { setErr((e as ApiError).message); } finally { setBusy(false); }
  }, [onChange]);

  return (
    <div>
      {value ? (
        <div style={{ position: "relative" }}>
          <img src={value} alt="" style={{ width: "100%", maxHeight: 180, objectFit: "cover", borderRadius: 10, border: "1px solid var(--border)" }} />
          <button type="button" className="btn-mini danger" style={{ position: "absolute", top: 8, right: 8 }} onClick={() => onChange("")}>✕ Remove</button>
        </div>
      ) : (
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f) upload(f); }}
          onClick={() => fileRef.current?.click()}
          style={{ border: `2px dashed ${drag ? "var(--accent)" : "var(--border)"}`, borderRadius: 12, padding: "26px 16px", textAlign: "center", cursor: "pointer", background: drag ? "var(--bg)" : "transparent" }}>
          <div style={{ fontSize: 26 }}>📷</div>
          <div style={{ fontSize: 13.5, fontWeight: 600, marginTop: 6 }}>{busy ? "Uploading…" : "Click to upload or drag & drop"}</div>
          <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>PNG, JPG, WebP or GIF up to 10MB</div>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }} />
        </div>
      )}
      {err && <div className="error" style={{ marginTop: 8 }}>{err}</div>}
      <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "8px 0 4px" }}>
        <div style={{ flex: 1, height: 1, background: "var(--border)" }} /><span className="muted" style={{ fontSize: 11 }}>OR</span><div style={{ flex: 1, height: 1, background: "var(--border)" }} />
      </div>
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder="https://… (paste a public image URL)" style={inp} />
    </div>
  );
}

/* Add Post modal — Update / Offer / Event, each pushed to Google as a localPost. */
function PostModal({ locations, defaultLoc, seed, onClose, onSaved }:
  { locations: GbpLocationItem[]; defaultLoc?: string | null; seed?: { type?: string; summary?: string; image_url?: string } | null; onClose: () => void; onSaved: () => void }) {
  const [type, setType] = useState(seed?.type ?? "STANDARD");
  const [loc, setLoc] = useState(defaultLoc || locations[0]?.id || "");
  const [form, setForm] = useState({
    summary: seed?.summary ?? "", image_url: seed?.image_url ?? "", cta_url: "",
    coupon_code: "", terms: "", event_start: "", event_end: "", schedule_at: "",
  });
  const [busy, setBusy] = useState(false);
  const [genBusy, setGenBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function generate() {
    const t = getToken(); if (!t) return;
    const topic = (form.summary.trim() || window.prompt("What should this post be about?") || "").trim();
    if (!topic) return;
    setGenBusy(true); setErr(null);
    try { const r = await api.gbp.generatePost(t, { topic, type, location: loc || undefined }); set("summary", r.text); }
    catch (e) { setErr((e as ApiError).message); } finally { setGenBusy(false); }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const t = getToken(); if (!t) return;
    if (!loc) { setErr("Add a location first (Sync from Google)."); return; }
    setBusy(true); setErr(null);
    try {
      await api.gbp.createPost(t, {
        location: loc, summary: form.summary, type,
        image_url: form.image_url || null,
        cta_type: form.cta_url ? "LEARN_MORE" : "NONE",
        cta_url: form.cta_url || null,
        schedule_at: form.schedule_at || null,
        coupon_code: type === "OFFER" ? (form.coupon_code || null) : null,
        terms: type === "OFFER" ? (form.terms || null) : null,
        event_start: type !== "STANDARD" ? (form.event_start || null) : null,
        event_end: type !== "STANDARD" ? (form.event_end || null) : null,
      });
      onSaved();
    } catch (e2) { setErr((e2 as ApiError).message); } finally { setBusy(false); }
  }

  return (
    <div className="msg-info-overlay" onClick={onClose} style={{ zIndex: 200 }}>
      <div className="msg-info-panel" onClick={(e) => e.stopPropagation()} style={{ width: "min(560px, 94vw)", maxWidth: "94vw" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>Add Post</h2>
          <button className="btn-mini" onClick={onClose}>✕</button>
        </div>
        <div style={{ display: "flex", gap: 6, background: "var(--bg)", padding: 4, borderRadius: 10, marginBottom: 14 }}>
          {POST_TABS.map((pt) => (
            <button key={pt.v} type="button" onClick={() => setType(pt.v)}
              style={{ flex: 1, padding: "8px 0", border: "none", borderRadius: 8, cursor: "pointer", fontSize: 13, fontWeight: 700,
                background: type === pt.v ? "var(--accent)" : "transparent", color: type === pt.v ? "#fff" : "var(--muted)" }}>{pt.label}</button>
          ))}
        </div>
        <form onSubmit={save}>
          {locations.length > 1 && <div className="field"><label>Location</label><LocationPicker locations={locations} value={loc} onChange={setLoc} /></div>}
          <div className="field"><label>Image <span className="muted">(optional)</span></label><ImageDrop value={form.image_url} onChange={(u) => set("image_url", u)} /></div>
          <div className="field">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <label style={{ marginBottom: 0 }}>Description</label>
              <button type="button" className="btn-mini" disabled={genBusy} onClick={generate}>{genBusy ? "Writing…" : "✨ Generate with AI"}</button>
            </div>
            <textarea value={form.summary} onChange={(e) => set("summary", e.target.value)} required rows={4} maxLength={1500}
              placeholder="Describe the update, offer, or event…" style={{ ...inp, resize: "vertical", fontFamily: "inherit", marginTop: 6 }} />
            <div className="muted" style={{ fontSize: 11, textAlign: "right" }}>{form.summary.length} / 1500</div>
          </div>
          <div className="field"><label>Call to Action URL <span className="muted">(optional)</span></label>
            <input value={form.cta_url} onChange={(e) => set("cta_url", e.target.value)} placeholder="https://…" style={inp} /></div>

          {type === "OFFER" && <>
            <div className="field"><label>Coupon Code</label><input value={form.coupon_code} onChange={(e) => set("coupon_code", e.target.value)} placeholder="e.g. SAVE20" style={inp} /></div>
            <div className="field"><label>Terms &amp; Conditions</label><textarea value={form.terms} onChange={(e) => set("terms", e.target.value)} rows={2} placeholder="Offer terms…" style={{ ...inp, resize: "vertical", fontFamily: "inherit" }} /></div>
          </>}
          {type !== "STANDARD" && (
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <div className="field" style={{ flex: "1 1 150px", minWidth: 0 }}><label>Start Date &amp; Time</label><input type="datetime-local" value={form.event_start} onChange={(e) => set("event_start", e.target.value)} style={{ ...inp, minWidth: 0 }} /></div>
              <div className="field" style={{ flex: "1 1 150px", minWidth: 0 }}><label>End Date &amp; Time</label><input type="datetime-local" value={form.event_end} onChange={(e) => set("event_end", e.target.value)} style={{ ...inp, minWidth: 0 }} /></div>
            </div>
          )}
          <div className="field"><label>Schedule <span className="muted">(leave blank to publish now)</span></label>
            <input type="datetime-local" value={form.schedule_at} onChange={(e) => set("schedule_at", e.target.value)} style={inp} /></div>

          {err && <div className="error">{err}</div>}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 6 }}>
            <button type="button" className="btn-mini" onClick={onClose}>Cancel</button>
            <button className="btn" disabled={busy} style={{ width: "auto", padding: "11px 24px" }}>{busy ? "Saving…" : "Save Post"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* Upload Photo modal — category + caption (with AI) + schedule. */
function PhotoModal({ locations, defaultLoc, onClose, onSaved }: { locations: GbpLocationItem[]; defaultLoc?: string | null; onClose: () => void; onSaved: () => void }) {
  const [loc, setLoc] = useState(defaultLoc || locations[0]?.id || "");
  const [form, setForm] = useState({ image_url: "", caption: "", category: "ADDITIONAL", schedule_at: "" });
  const [busy, setBusy] = useState(false);
  const [genBusy, setGenBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function genCaption() {
    const t = getToken(); if (!t) return;
    const topic = (form.caption.trim() || window.prompt("What is this photo of?") || "").trim();
    if (!topic) return;
    setGenBusy(true); setErr(null);
    try { const r = await api.gbp.captionPhoto(t, { topic, location: loc || undefined }); set("caption", r.text); }
    catch (e) { setErr((e as ApiError).message); } finally { setGenBusy(false); }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const t = getToken(); if (!t) return;
    if (!loc) { setErr("Add a location first (Sync from Google)."); return; }
    if (!form.image_url) { setErr("Add a photo (upload or paste an image URL)."); return; }
    setBusy(true); setErr(null);
    try {
      await api.gbp.createPhoto(t, { location: loc, image_url: form.image_url, caption: form.caption || null, category: form.category, schedule_at: form.schedule_at || null });
      onSaved();
    } catch (e2) { setErr((e2 as ApiError).message); } finally { setBusy(false); }
  }

  return (
    <div className="msg-info-overlay" onClick={onClose} style={{ zIndex: 200 }}>
      <div className="msg-info-panel" onClick={(e) => e.stopPropagation()} style={{ width: "min(520px, 94vw)", maxWidth: "94vw" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
          <h2 style={{ margin: 0 }}>Upload Photo</h2>
          <button className="btn-mini" onClick={onClose}>✕</button>
        </div>
        <p className="muted" style={{ fontSize: 12.5, margin: "0 0 12px" }}>Add photos to your Google Business Profile.</p>
        <form onSubmit={save}>
          {locations.length > 1 && <div className="field"><label>Location</label><LocationPicker locations={locations} value={loc} onChange={setLoc} /></div>}
          <div className="field"><label>Photo</label><ImageDrop value={form.image_url} onChange={(u) => set("image_url", u)} /></div>
          <div className="field"><label>Category <span className="muted">(optional)</span></label>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 8 }}>
              {PHOTO_CATEGORIES.map((c) => (
                <button key={c.v} type="button" onClick={() => set("category", c.v)}
                  style={{ padding: "10px 8px", borderRadius: 10, cursor: "pointer", fontSize: 12.5, fontWeight: 600, textAlign: "center",
                    border: `1px solid ${form.category === c.v ? "var(--accent)" : "var(--border)"}`,
                    background: form.category === c.v ? "var(--bg)" : "var(--card)", color: form.category === c.v ? "var(--accent)" : "var(--text)" }}>
                  <div style={{ fontSize: 16 }}>{c.icon}</div>{c.label}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <label style={{ marginBottom: 0 }}>Caption <span className="muted">(optional)</span></label>
              <button type="button" className="btn-mini" disabled={genBusy} onClick={genCaption}>{genBusy ? "Writing…" : "✨ Generate caption with AI"}</button>
            </div>
            <textarea value={form.caption} onChange={(e) => set("caption", e.target.value)} rows={2} maxLength={255} placeholder="Describe this photo…" style={{ ...inp, resize: "vertical", fontFamily: "inherit", marginTop: 6 }} />
          </div>
          <div className="field"><label>Schedule <span className="muted">(leave blank to publish now)</span></label>
            <input type="datetime-local" value={form.schedule_at} onChange={(e) => set("schedule_at", e.target.value)} style={inp} /></div>
          {err && <div className="error">{err}</div>}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 6 }}>
            <button type="button" className="btn-mini" onClick={onClose}>Cancel</button>
            <button className="btn" disabled={busy} style={{ width: "auto", padding: "11px 24px" }}>{busy ? "Saving…" : "Save Photo"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ContentStat({ label, value, icon, bg, fg }: { label: string; value: React.ReactNode; icon: string; bg: string; fg: string }) {
  return (
    <div className="panel" style={{ padding: "14px 16px", display: "flex", alignItems: "center", gap: 12 }}>
      <div style={{ width: 40, height: 40, borderRadius: 11, display: "grid", placeItems: "center", fontSize: 18, background: bg, color: fg }}>{icon}</div>
      <div><div style={{ fontSize: 24, fontWeight: 800, lineHeight: 1 }}>{value}</div><div className="muted" style={{ fontSize: 11.5, textTransform: "uppercase", letterSpacing: ".03em", marginTop: 3 }}>{label}</div></div>
    </div>
  );
}

const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");

/** Post caption clamped to 3 lines with a Read more / Show less toggle. */
function PostSummary({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (el) setOverflowing(el.scrollHeight > el.clientHeight + 1);
  }, [text]);
  const clamp = expanded
    ? {}
    : { display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical" as const, overflow: "hidden" };
  return (
    <div>
      <p ref={ref} style={{ margin: 0, fontSize: 13.5, whiteSpace: "pre-wrap", lineHeight: 1.5, ...clamp }}>{text}</p>
      {(overflowing || expanded) && (
        <button type="button" onClick={() => setExpanded((v) => !v)}
          style={{ border: "none", background: "transparent", color: "var(--accent)", cursor: "pointer", fontSize: 12.5, fontWeight: 700, padding: "3px 0 0" }}>
          {expanded ? "Show less" : "Read more"}
        </button>
      )}
    </div>
  );
}

function PostsPhotosTab({ locations, activeLoc }: { locations: GbpLocationItem[]; activeLoc: string | null }) {
  const [posts, setPosts] = useState<GbpPostItem[]>([]);
  const [counts, setCounts] = useState({ total: 0, published: 0, scheduled: 0, draft: 0 });
  const [photos, setPhotos] = useState<GbpPhotoItem[]>([]);
  const [sub, setSub] = useState<"posts" | "photos" | "ai">("posts");
  const [filter, setFilter] = useState<"all" | "PUBLISHED" | "SCHEDULED" | "DRAFT">("all");
  const [page, setPage] = useState(1);
  const POSTS_PER_PAGE = 9;
  const [showPost, setShowPost] = useState(false);
  const [showPhoto, setShowPhoto] = useState(false);
  const [seed, setSeed] = useState<{ type?: string; summary?: string; image_url?: string } | null>(null);
  const [planning, setPlanning] = useState(false);
  const [planCount, setPlanCount] = useState(2); // how many posts the AI content plan generates (custom)
  const [planTheme, setPlanTheme] = useState(""); // professional post theme for the content plan ("" = auto mix)

  const loadPosts = useCallback(() => { const t = getToken(); if (t) api.gbp.posts(t, activeLoc ?? undefined).then((r) => { setPosts(r.posts); setCounts(r.counts); }).catch(() => {}); }, [activeLoc]);
  const loadPhotos = useCallback(() => { const t = getToken(); if (t) api.gbp.photos(t).then((r) => setPhotos(r.photos)).catch(() => {}); }, []);
  useEffect(() => { loadPosts(); loadPhotos(); }, [loadPosts, loadPhotos]);

  async function publishPost(id: string) { const t = getToken(); if (!t) return; try { await api.gbp.publishPost(t, id); loadPosts(); } catch (e) { toastError(e as ApiError); } }
  async function removePost(id: string) { const t = getToken(); if (!t || !(await confirmDialog({ message: "Delete this post?", danger: true }))) return; try { await api.gbp.deletePost(t, id); loadPosts(); } catch (e) { toastError(e as ApiError); } }
  async function publishPhoto(id: string) { const t = getToken(); if (!t) return; try { await api.gbp.publishPhoto(t, id); loadPhotos(); } catch (e) { toastError(e as ApiError); } }
  async function removePhoto(id: string) { const t = getToken(); if (!t || !(await confirmDialog({ message: "Delete this photo?", danger: true }))) return; try { await api.gbp.deletePhoto(t, id); loadPhotos(); } catch (e) { toastError(e as ApiError); } }
  async function autoPlan() {
    const t = getToken(); if (!t) return;
    const n = Math.max(1, Math.min(14, planCount || 2));
    const themeLabel = POST_THEMES.find((x) => x.key === planTheme)?.label ?? "Auto";
    if (!(await confirmDialog({ title: "Generate AI posts?", message: `Let AI generate ${n} professional post${n > 1 ? "s" : ""} (theme: ${themeLabel}) WITH an AI image each, and schedule them (spread across the week)? Uses AI credits (images cost extra). To make text-only posts instead, use "+ Add Post".`, confirmText: "Generate" }))) return;
    setPlanning(true);
    try {
      // Images on by default — that's what most users expect. Image generation
      // needs a Gemini/OpenAI image model (Settings → AI Provider); the response
      // says if any image could not be made and why. Cadence spreads n posts
      // across the week so it never exceeds the chosen count per week.
      const r = await api.gbp.autoPlanPosts(t, { count: n, cadence_days: Math.max(1, Math.ceil(7 / n)), with_images: true, location: activeLoc ?? undefined, theme: planTheme || undefined });
      setSub("posts"); setFilter("SCHEDULED"); loadPosts();
      toast(r.message || `${r.created} posts scheduled.`, "success");
    } catch (e) { toastError(e as ApiError); }
    finally { setPlanning(false); }
  }

  const shownPosts = posts.filter((p) =>
    filter === "all" ? true : filter === "DRAFT" ? (p.status === "DRAFT" || p.status === "FAILED") : p.status === filter);
  const pageCount = Math.max(1, Math.ceil(shownPosts.length / POSTS_PER_PAGE));
  const pageSafe = Math.min(page, pageCount);
  const pagePosts = shownPosts.slice((pageSafe - 1) * POSTS_PER_PAGE, pageSafe * POSTS_PER_PAGE);

  const subTabs = [
    { k: "posts", label: `Posts (${counts.total})` },
    { k: "photos", label: `Photos & Media (${photos.length})` },
    { k: "ai", label: "✨ AI Generate" },
  ] as const;
  const filters = [
    { k: "all", label: "All" }, { k: "PUBLISHED", label: "Published" },
    { k: "SCHEDULED", label: "Scheduled" }, { k: "DRAFT", label: "Draft / Failed" },
  ] as const;

  return (
    <div>
      {planning && <TaskOverlay label="Creating your content plan…" sub="AI is writing posts and designing a unique image for each one" />}
      {/* header actions */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
        <div>
          <h2 style={{ fontSize: 18, margin: 0 }}>Posts &amp; Photos</h2>
          <p className="muted" style={{ fontSize: 13, margin: "2px 0 0" }}>Manage your Google Business Profile posts, photos and media.</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select value={planTheme} onChange={(e) => setPlanTheme(e.target.value)} title="Post theme — every post is built around this"
            style={{ padding: "7px 10px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 12.5, background: "var(--card)", color: "var(--text)", fontWeight: 600 }}>
            {POST_THEMES.map((t) => <option key={t.key} value={t.key}>{t.icon} {t.label}</option>)}
          </select>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 4, border: "1px solid var(--border)", borderRadius: 10, padding: "3px 6px 3px 10px", fontSize: 12.5 }}>
            <span className="muted">Posts</span>
            <input type="number" min={1} max={14} value={planCount}
              onChange={(e) => setPlanCount(Math.max(1, Math.min(14, Number(e.target.value) || 1)))}
              style={{ width: 44, padding: "4px 6px", border: "1px solid var(--border)", borderRadius: 8, fontSize: 13 }} title="How many posts to generate" />
          </div>
          <button className="btn-mini" onClick={autoPlan} disabled={planning} title="AI generates this many professional posts from your profile and schedules them across the week">{planning ? "✨ Planning…" : "✨ AI content plan"}</button>
          <button className="btn-mini" onClick={() => setShowPhoto(true)}>📷 Upload Photo</button>
          <button className="btn" style={{ width: "auto", padding: "10px 18px" }} onClick={() => { setSeed(null); setShowPost(true); }}>+ Add Post</button>
        </div>
      </div>

      {/* stat tiles */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(190px,1fr))", gap: 12, marginBottom: 16 }}>
        <ContentStat label="Total Posts" value={counts.total} icon="📝" bg="#eef1ff" fg="#4c57d8" />
        <ContentStat label="Published" value={counts.published} icon="✓" bg="#e7f7ef" fg="#0a7d47" />
        <ContentStat label="Scheduled" value={counts.scheduled} icon="⏰" bg="#fef3e2" fg="#b45309" />
        <ContentStat label="Photos" value={photos.length} icon="🖼️" bg="#fdeef4" fg="#db2777" />
      </div>

      {/* sub-tabs */}
      <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
        {subTabs.map((s) => (
          <button key={s.k} onClick={() => setSub(s.k)}
            style={{ padding: "8px 16px", borderRadius: 999, cursor: "pointer", fontSize: 13, fontWeight: 700, border: "1px solid var(--border)",
              background: sub === s.k ? "var(--accent)" : "var(--card)", color: sub === s.k ? "#fff" : "var(--muted)" }}>{s.label}</button>
        ))}
      </div>

      {/* POSTS */}
      {sub === "posts" && <>
        <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
          {filters.map((f) => (
            <button key={f.k} onClick={() => { setFilter(f.k); setPage(1); }}
              style={{ padding: "6px 14px", borderRadius: 999, cursor: "pointer", fontSize: 12.5, fontWeight: 600, border: "none",
                background: filter === f.k ? "#eef1ff" : "transparent", color: filter === f.k ? "var(--accent)" : "var(--muted)" }}>{f.label}</button>
          ))}
        </div>
        {shownPosts.length === 0 ? (
          <div className="panel" style={{ padding: 40, textAlign: "center" }}>
            <div style={{ fontSize: 30 }}>📝</div>
            <p className="muted" style={{ marginTop: 6 }}>No posts yet. Click “+ Add Post” to create your first update, offer, or event.</p>
          </div>
        ) : (
          <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 14, alignItems: "stretch" }}>
            {pagePosts.map((p) => (
              <div key={p.id} className="panel" style={{ padding: 0, overflow: "hidden", display: "flex", flexDirection: "column", height: "100%" }}>
                {/* Full post image on a fixed-height backdrop — never cropped, uniform across cards */}
                <div style={{ width: "100%", height: 190, background: "#f3f4f8", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", flex: "0 0 auto" }}>
                  {p.image_url
                    ? <img src={p.image_url} alt="" style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }} />
                    : <span style={{ fontSize: 30, opacity: 0.4 }}>📝</span>}
                </div>
                <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 8, flex: 1 }}>
                  <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    <StatusBadge s={p.status} />
                    <span style={{ fontSize: 10.5, fontWeight: 700, color: "var(--accent)", background: "#eef1ff", padding: "2px 8px", borderRadius: 999 }}>{p.type === "STANDARD" ? "UPDATE" : p.type}</span>
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {p.location?.name}
                    {p.status === "SCHEDULED" && p.scheduled_at && <> · ⏰ {fmtDate(p.scheduled_at)}</>}
                  </div>
                  <PostSummary text={p.summary} />
                  {p.coupon_code && <div style={{ fontSize: 13 }}>🎟️ Coupon: <b>{p.coupon_code}</b></div>}
                  {(p.event_start || p.event_end) && <div className="muted" style={{ fontSize: 12.5 }}>📅 {fmtDate(p.event_start)}{p.event_end ? ` → ${fmtDate(p.event_end)}` : ""}</div>}
                  {p.terms && <div className="muted" style={{ fontSize: 12 }}>Terms: {p.terms}</div>}
                  {p.cta_url && <div style={{ fontSize: 12.5, color: "var(--accent)", wordBreak: "break-all" }}>▸ Learn more → {p.cta_url}</div>}
                  {p.status === "FAILED" && p.fail_reason && (
                    <div style={{ fontSize: 12.5, color: "#c53030", background: "#fdecec", border: "1px solid #f5c6c6", borderRadius: 8, padding: "8px 11px" }}>
                      ⚠️ {p.fail_reason}
                    </div>
                  )}
                  <div style={{ display: "flex", gap: 6, marginTop: "auto", paddingTop: 6 }}>
                    {p.status !== "PUBLISHED" && <button className="btn-mini" onClick={() => publishPost(p.id)}>Publish now</button>}
                    <button className="btn-mini danger" onClick={() => removePost(p.id)}>Delete</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
          {pageCount > 1 && (
            <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 6, marginTop: 18, flexWrap: "wrap" }}>
              <button className="btn-mini" disabled={pageSafe <= 1} onClick={() => setPage((n) => Math.max(1, n - 1))}>← Prev</button>
              {Array.from({ length: pageCount }, (_, i) => i + 1)
                .filter((n) => n === 1 || n === pageCount || Math.abs(n - pageSafe) <= 1)
                .reduce<(number | "…")[]>((acc, n, idx, arr) => {
                  if (idx > 0 && n - (arr[idx - 1] as number) > 1) acc.push("…");
                  acc.push(n);
                  return acc;
                }, [])
                .map((n, i) => n === "…"
                  ? <span key={`e${i}`} className="muted" style={{ padding: "0 4px" }}>…</span>
                  : <button key={n} onClick={() => setPage(n)}
                      style={{ minWidth: 34, padding: "6px 10px", borderRadius: 8, cursor: "pointer", fontSize: 13, fontWeight: 700,
                        border: "1px solid var(--border)", background: n === pageSafe ? "var(--accent)" : "var(--card)", color: n === pageSafe ? "#fff" : "var(--muted)" }}>{n}</button>)}
              <button className="btn-mini" disabled={pageSafe >= pageCount} onClick={() => setPage((n) => Math.min(pageCount, n + 1))}>Next →</button>
            </div>
          )}
          <div className="muted" style={{ textAlign: "center", fontSize: 12, marginTop: 8 }}>
            Showing {(pageSafe - 1) * POSTS_PER_PAGE + 1}–{Math.min(pageSafe * POSTS_PER_PAGE, shownPosts.length)} of {shownPosts.length} posts
          </div>
          </>
        )}
      </>}

      {/* PHOTOS */}
      {sub === "photos" && (
        photos.length === 0 ? (
          <div className="panel" style={{ padding: 40, textAlign: "center" }}>
            <div style={{ fontSize: 30 }}>🖼️</div>
            <p className="muted" style={{ marginTop: 6 }}>No photos yet. Click “📷 Upload Photo” to add your first one.</p>
          </div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px,1fr))", gap: 12 }}>
            {photos.map((p) => (
              <div key={p.id} className="panel" style={{ padding: 10 }}>
                <img src={p.image_url} alt={p.caption ?? ""} style={{ width: "100%", height: 120, objectFit: "cover", borderRadius: 8 }} />
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
                  <StatusBadge s={p.status} />
                  <div style={{ display: "flex", gap: 4 }}>
                    {p.status !== "PUBLISHED" && <button className="btn-mini" style={{ padding: "4px 8px" }} onClick={() => publishPhoto(p.id)}>Publish</button>}
                    <button className="btn-mini danger" style={{ padding: "4px 8px" }} onClick={() => removePhoto(p.id)}>✕</button>
                  </div>
                </div>
                <div className="muted" style={{ fontSize: 10.5, marginTop: 6, textTransform: "capitalize" }}>{p.category.replace(/_/g, " ").toLowerCase()}</div>
                {p.caption && <div style={{ fontSize: 12, marginTop: 2 }}>{p.caption}</div>}
                {p.status === "SCHEDULED" && p.scheduled_at && <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>⏰ {fmtDate(p.scheduled_at)}</div>}
              </div>
            ))}
          </div>
        )
      )}

      {/* AI GENERATE */}
      {sub === "ai" && <AiGenerate locations={locations} onDraft={(s) => { setSeed(s); setShowPost(true); }} />}

      {showPost && <PostModal locations={locations} defaultLoc={activeLoc} seed={seed} onClose={() => setShowPost(false)} onSaved={() => { setShowPost(false); setSub("posts"); loadPosts(); }} />}
      {showPhoto && <PhotoModal locations={locations} defaultLoc={activeLoc} onClose={() => setShowPhoto(false)} onSaved={() => { setShowPhoto(false); setSub("photos"); loadPhotos(); }} />}
    </div>
  );
}

/* AI Generate — draft a post body with AI, then open the composer prefilled. */
function AiGenerate({ locations, onDraft }: { locations: GbpLocationItem[]; onDraft: (s: { type: string; summary: string; image_url?: string }) => void }) {
  const [type, setType] = useState("STANDARD");
  const [loc, setLoc] = useState(locations[0]?.id ?? "");
  const [topic, setTopic] = useState("");
  const [image, setImage] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function generate() {
    const t = getToken(); if (!t) return;
    if (!topic.trim() && !image) { setErr("Add a topic or upload an image for the AI to work from."); return; }
    setBusy(true); setErr(null);
    try {
      const r = await api.gbp.generatePost(t, { topic: topic.trim() || "Write a post based on the attached image", type, location: loc || undefined, image_url: image || undefined });
      onDraft({ type, summary: r.text, image_url: image || undefined });
    } catch (e) { setErr((e as ApiError).message); } finally { setBusy(false); }
  }

  return (
    <div className="panel" style={{ maxWidth: 560 }}>
      <h2 style={{ fontSize: 16, marginTop: 0 }}>✨ AI post generator</h2>
      <p className="muted" style={{ fontSize: 13, marginTop: -6 }}>Give a topic — or upload a photo and the AI will see it — then review and publish. It auto-uses your connected Google profile.</p>
      {err && <div className="error">{err}</div>}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <div className="field" style={{ flex: 1, minWidth: 160 }}><label>Post type</label>
          <select value={type} onChange={(e) => setType(e.target.value)} style={inp}>
            {POST_TABS.map((pt) => <option key={pt.v} value={pt.v}>{pt.label}</option>)}
          </select>
        </div>
        {locations.length > 1 && <div className="field" style={{ flex: 1, minWidth: 160 }}><label>Location</label><LocationPicker locations={locations} value={loc} onChange={setLoc} /></div>}
      </div>
      <div className="field"><label>Reference image <span className="muted">(optional — AI reads it)</span></label><ImageDrop value={image} onChange={setImage} /></div>
      <div className="field"><label>What should this post be about?</label>
        <textarea value={topic} onChange={(e) => setTopic(e.target.value)} rows={3} placeholder="e.g. Diwali discount on all services this week" style={{ ...inp, resize: "vertical", fontFamily: "inherit" }} /></div>
      <button className="btn" disabled={busy} onClick={generate}>{busy ? "Generating…" : "✨ Generate draft"}</button>
      <p className="muted" style={{ fontSize: 11, marginTop: 8 }}>Uses AI credits. The draft opens in the composer for review before publishing.</p>
    </div>
  );
}

/* ---------------- Website generator ---------------- */
function WebsiteTab({ hasLocations, activeLoc }: { hasLocations: boolean; activeLoc: string | null }) {
  const [site, setSite] = useState<BusinessSiteInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // The website is per-profile: always load / generate the one for the ACTIVE
  // Google Business Profile, and reload it whenever the active profile changes.
  useEffect(() => {
    const t = getToken(); if (!t) return;
    setLoading(true); setSite(null);
    api.gbp.site(t, activeLoc ?? undefined).then((r) => setSite(r.site)).catch(() => {}).finally(() => setLoading(false));
  }, [activeLoc]);

  async function generate() {
    const t = getToken(); if (!t) return;
    setBusy(true); setErr(null);
    try { const r = await api.gbp.generateSite(t, activeLoc ?? undefined); setSite(r.site); }
    catch (e) { setErr((e as ApiError).message); } finally { setBusy(false); }
  }
  function copyUrl() { if (!site) return; navigator.clipboard?.writeText(site.url); setCopied(true); setTimeout(() => setCopied(false), 1800); }

  if (loading) return <div className="panel" style={{ padding: 28, textAlign: "center" }}><span className="muted">Loading…</span></div>;

  const features = [
    { icon: "✍️", t: "AI-written copy", s: "Tagline, about & services" },
    { icon: "⭐", t: "Live reviews", s: "Your Google reviews, embedded" },
    { icon: "🗺️", t: "Map, address & hours", s: "Embedded map + opening times" },
    { icon: "💬", t: "WhatsApp & call", s: "One-tap chat & call buttons" },
    { icon: "🖼️", t: "Photo gallery", s: "Your published GBP photos" },
    { icon: "🌐", t: "Live shareable URL", s: "Send it anywhere in seconds" },
  ];

  return (
    <div>
      <div className="panel" style={{ background: "var(--brand-grad)", color: "#fff", padding: "26px 24px", marginBottom: 16, border: "none" }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 22, color: "#fff" }}>⚡ Instant Business Website</h2>
            <p style={{ margin: "6px 0 0", fontSize: 14, opacity: .95, maxWidth: 560 }}>
              Generate a ready-to-share landing page from your Google Business Profile — AI-written hero, about &amp; services, your live reviews and photos — ready in seconds.
            </p>
          </div>
          <button className="lph-btn lph-btn-white lph-btn-lg" style={{ background: "#fff", color: "#3a44c0", border: "none", borderRadius: 12, padding: "13px 22px", fontWeight: 700, cursor: "pointer" }}
            disabled={busy || !hasLocations} onClick={generate}>
            {busy ? "Generating…" : site ? "↻ Regenerate" : "⚡ Generate my website"}
          </button>
        </div>
      </div>

      {!hasLocations && <div className="panel" style={{ marginBottom: 16, textAlign: "center", padding: 20 }}><span className="muted">Connect your Google Business Profile and Sync a location first, then generate your website.</span></div>}
      {err && <div className="error">{err}</div>}

      {site && (
        <div className="panel" style={{ marginBottom: 16, borderLeft: "4px solid var(--green)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "var(--green)", textTransform: "uppercase", letterSpacing: ".04em" }}>● Live</div>
              <a href={site.url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 16, fontWeight: 700, wordBreak: "break-all" }}>{site.url}</a>
              <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{site.published_at ? `Updated ${new Date(site.published_at).toLocaleString()}` : ""}</div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn-mini" onClick={copyUrl}>{copied ? "✓ Copied" : "Copy link"}</button>
              <a className="btn-mini" href={site.url} target="_blank" rel="noopener noreferrer">Open ↗</a>
            </div>
          </div>
          <div style={{ marginTop: 14, borderRadius: 12, overflow: "hidden", border: "1px solid var(--border)", height: 420 }}>
            <iframe title="Your website" src={site.url} style={{ width: "100%", height: "100%", border: "none" }} />
          </div>
        </div>
      )}

      <div className="panel">
        <h2 style={{ fontSize: 15, marginTop: 0 }}>What's included</h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px,1fr))", gap: 12 }}>
          {features.map((f) => (
            <div key={f.t} style={{ display: "flex", gap: 10, padding: "12px 14px", border: "1px solid var(--border)", borderRadius: 12 }}>
              <span style={{ fontSize: 20 }}>{f.icon}</span>
              <div><div style={{ fontSize: 13.5, fontWeight: 700 }}>{f.t}</div><div className="muted" style={{ fontSize: 12 }}>{f.s}</div></div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------------- Insights ---------------- */
function isoDay(offsetDays: number) {
  const d = new Date();
  d.setDate(d.getDate() - offsetDays);
  return d.toISOString().slice(0, 10);
}

function InsightsTab({ locations, activeLoc }: { locations: GbpLocationItem[]; activeLoc: string | null }) {
  const [data, setData] = useState<GbpInsights | null>(null);
  const [days, setDays] = useState(30);
  const [mode, setMode] = useState<"preset" | "custom">("preset");
  // Default custom range: yesterday (Google data lags ~1-2 days). Single day = start===end.
  const [start, setStart] = useState(() => isoDay(2));
  const [end, setEnd] = useState(() => isoDay(1));
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const custom = mode === "custom";
  const load = useCallback(() => {
    const t = getToken(); if (!t) return;
    setLoading(true);
    const range = custom && start && end ? { start, end } : undefined;
    // Insights for the ACTIVE location only.
    api.gbp.insights(t, days, activeLoc ?? undefined, range).then(setData).catch((e) => setErr((e as ApiError).message)).finally(() => setLoading(false));
  }, [days, custom, start, end, activeLoc]);
  useEffect(() => { load(); }, [load]);

  async function exportCsv() {
    const t = getToken(); if (!t) return;
    const base = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8000/api/v1";
    const qs = custom && start && end ? `start=${start}&end=${end}` : `days=${days}`;
    const res = await fetch(`${base}/gbp/insights/export?${qs}`, { headers: { Authorization: `Bearer ${t}` } });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "gbp-insights.csv"; a.click(); URL.revokeObjectURL(url);
  }

  const today = isoDay(0);

  const metricCards = [
    { k: "impressions", icon: "👁️", bg: "#eef3ff" },
    { k: "CALL_CLICKS", icon: "📞", bg: "#e9faf1" },
    { k: "BUSINESS_CONVERSATIONS", icon: "💬", bg: "#eafaff" },
    { k: "BUSINESS_BOOKINGS", icon: "📅", bg: "#fdeef6" },
    { k: "BUSINESS_DIRECTION_REQUESTS", icon: "🧭", bg: "#f3eeff" },
    { k: "WEBSITE_CLICKS", icon: "🌐", bg: "#fff4e6" },
  ];
  const series = data?.series ?? [];
  const maxV = Math.max(1, ...series.map((s) => s.value));

  return (
    <div>
      <div className="panel" style={{ padding: 12, marginBottom: 16, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>Period</span>
        <select
          value={custom ? "custom" : String(days)}
          onChange={(e) => { if (e.target.value === "custom") { setMode("custom"); } else { setMode("preset"); setDays(Number(e.target.value)); } }}
          style={{ padding: "8px 10px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 13 }}
        >
          {[7, 30, 90].map((d) => <option key={d} value={d}>Last {d} days</option>)}
          <option value="custom">Custom range…</option>
        </select>
        {custom && (
          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            <input type="date" value={start} max={end || today} onChange={(e) => setStart(e.target.value)}
              style={{ padding: "7px 9px", border: "1px solid var(--border)", borderRadius: 9, fontSize: 13 }} />
            <span className="muted" style={{ fontSize: 12 }}>to</span>
            <input type="date" value={end} min={start} max={today} onChange={(e) => setEnd(e.target.value)}
              style={{ padding: "7px 9px", border: "1px solid var(--border)", borderRadius: 9, fontSize: 13 }} />
            <button className="btn-mini" onClick={() => { setStart(end); }} title="See just the end day">1 day</button>
          </div>
        )}
        <div style={{ flex: 1 }} />
        <button className="btn-mini" onClick={exportCsv} disabled={!data?.connected}>⬇ Export CSV</button>
      </div>

      {err && <div className="error">{err}</div>}
      {loading && <div className="panel" style={{ padding: 28, textAlign: "center" }}><span className="muted">Loading insights…</span></div>}

      {!loading && data && !data.connected && (
        <div className="panel" style={{ padding: 28, textAlign: "center" }}>
          <div style={{ fontSize: 34 }}>📈</div>
          <p className="muted" style={{ maxWidth: 420, margin: "8px auto 0" }}>{data.message ?? "Connect your Google Business Profile to see live performance insights."}</p>
        </div>
      )}

      {!loading && data?.connected && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px,1fr))", gap: 12, marginBottom: 16 }}>
            {metricCards.map((m) => <Stat key={m.k} label={data.labels[m.k] ?? m.k} value={(data.metrics[m.k] ?? 0).toLocaleString("en-IN")} icon={m.icon} bg={m.bg} />)}
          </div>
          <div className="panel">
            <h2 style={{ fontSize: 15 }}>Daily interactions</h2>
            {series.length === 0 ? <p className="muted" style={{ fontSize: 13 }}>No data for this period yet.</p> : (
              <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 160, marginTop: 10 }}>
                {series.map((s) => (
                  <div key={s.date} title={`${s.date}: ${s.value}`} style={{ flex: 1, background: "var(--brand-grad)", borderRadius: "3px 3px 0 0", height: `${(s.value / maxV) * 100}%`, minHeight: 2 }} />
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* ---------------- Health Score ---------------- */
function HealthTab() {
  const [data, setData] = useState<GbpHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [opt, setOpt] = useState<GbpOptimizeResult | null>(null);
  const [optBusy, setOptBusy] = useState(false);
  const [optErr, setOptErr] = useState<string | null>(null);
  useEffect(() => { const t = getToken(); if (!t) return; api.gbp.health(t).then(setData).finally(() => setLoading(false)); }, []);

  async function optimize() {
    const t = getToken(); if (!t) return;
    setOptBusy(true); setOptErr(null);
    try { const r = await api.gbp.optimize(t); setOpt(r); if (r.health) setData(r.health); }
    catch (e) { setOptErr((e as ApiError).message); } finally { setOptBusy(false); }
  }

  if (loading) return <div className="panel" style={{ padding: 28, textAlign: "center" }}><span className="muted">Scoring your profile…</span></div>;
  if (!data) return null;

  const ring = `conic-gradient(var(--accent) ${data.score * 3.6}deg, var(--border) 0deg)`;
  const prio = (p: string) => p === "critical" ? "#c53030" : p === "high" ? "#d97706" : "#0a7d47";

  return (
    <div style={{ display: "grid", gridTemplateColumns: "280px minmax(0,1fr)", gap: 16, alignItems: "start" }}>
      <div className="panel" style={{ textAlign: "center" }}>
        <div style={{ width: 150, height: 150, borderRadius: "50%", background: ring, margin: "8px auto", display: "grid", placeItems: "center" }}>
          <div style={{ width: 118, height: 118, borderRadius: "50%", background: "var(--card)", display: "grid", placeItems: "center" }}>
            <div><div style={{ fontSize: 38, fontWeight: 800 }}>{data.score}</div><div className="muted" style={{ fontSize: 12 }}>/ 100</div></div>
          </div>
        </div>
        <div style={{ fontWeight: 800, fontSize: 18, color: "var(--accent)" }}>{data.grade}</div>
        <p className="muted" style={{ fontSize: 12.5 }}>Google Business Profile health</p>
        <button className="btn" style={{ width: "100%", marginTop: 8 }} disabled={optBusy} onClick={optimize}>{optBusy ? "Optimizing…" : "⚡ One-Click Optimize"}</button>
        <p className="muted" style={{ fontSize: 11, marginTop: 6 }}>AI builds a prioritized action plan (3 credits).</p>
        {optErr && <div className="error" style={{ marginTop: 8 }}>{optErr}</div>}
      </div>

      <div style={{ display: "grid", gap: 16 }}>
        {opt && (
          <div className="panel" style={{ borderLeft: "3px solid var(--accent)" }}>
            <h2 style={{ fontSize: 15, marginTop: 0 }}>⚡ AI optimization plan {opt.source === "fallback" && <span className="muted" style={{ fontSize: 11, fontWeight: 400 }}>(AI off — basic plan)</span>}</h2>
            <p style={{ fontSize: 13.5, margin: "4px 0 10px" }}>{opt.summary}</p>
            <div style={{ display: "grid", gap: 8 }}>
              {opt.actions.map((a, i) => (
                <div key={i} style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 13.5 }}>
                  <span style={{ fontSize: 10, fontWeight: 800, textTransform: "uppercase", color: "#fff", background: prio(a.priority), padding: "2px 7px", borderRadius: 999, flex: "none" }}>{a.priority}</span>
                  {a.text ?? a.title}
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="panel">
          <h2 style={{ fontSize: 15 }}>Sub-scores</h2>
          {data.sub_scores.map((s) => (
            <div key={s.key} style={{ margin: "10px 0" }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 4 }}>
                <span>{s.label} <span className="muted">· {s.detail}</span></span><strong>{s.score}</strong>
              </div>
              <div style={{ height: 8, background: "var(--bg)", borderRadius: 999 }}>
                <div style={{ width: `${s.score}%`, height: "100%", background: "var(--brand-grad)", borderRadius: 999 }} />
              </div>
            </div>
          ))}
        </div>
        <div className="panel">
          <h2 style={{ fontSize: 15 }}>Do next</h2>
          {data.actions.length === 0 ? <p className="muted" style={{ fontSize: 13 }}>🎉 Your profile is in great shape — keep it up!</p> : (
            <div style={{ display: "grid", gap: 8 }}>
              {data.actions.map((a, i) => (
                <div key={i} style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 13.5 }}>
                  <span style={{ fontSize: 10, fontWeight: 800, textTransform: "uppercase", color: "#fff", background: prio(a.priority), padding: "2px 7px", borderRadius: 999, flex: "none" }}>{a.priority}</span>
                  {a.text ?? a.title}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------------- shared ---------------- */
const inp: React.CSSProperties = { width: "100%", padding: "10px 12px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 14 };

function GbpConnectBar() {
  const [conn, setConn] = useState<GbpConnection | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => { const token = getToken(); if (!token) return; api.gbp.connection(token).then(setConn).catch(() => {}); }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("gbp_connect");
    if (p) {
      toast(p === "success"
        ? "Google Business Profile connected. Click “Sync Profile” to pull your locations & reviews."
        : `Connection ${p.replace(/_/g, " ")}.`, p === "success" ? "success" : "error");
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  async function connect() { const token = getToken(); if (!token) return; setBusy(true); try { const r = await api.gbp.connect(token); window.location.href = r.url; } catch (e) { toastError(e as ApiError); setBusy(false); } }

  if (!conn) return null;
  // Once connected, this whole connect/disconnect row disappears — the dashboard
  // shows the business data instead. It only shows while NOT connected (or not
  // configured), to guide the user to link Google.
  if (conn.connected) return null;

  const highlight = conn.configured;
  return (
    <>
      {highlight && <style>{`@keyframes eydiaPulse{0%,100%{box-shadow:0 0 0 0 rgba(91,107,245,.45)}50%{box-shadow:0 0 0 12px rgba(91,107,245,0)}}`}</style>}
      <div className="panel" data-tour="gbp-connect" style={{
        padding: "12px 16px", marginBottom: 14, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap",
        borderLeft: `3px solid ${highlight ? "var(--accent)" : "var(--border)"}`,
        ...(highlight ? { border: "2px solid var(--accent)", background: "linear-gradient(135deg,#eef0ff,#f7f8ff)", animation: "eydiaPulse 2s infinite" } : {}),
      }}>
        <span style={{ fontSize: highlight ? 26 : 20 }}>🔗</span>
        <div style={{ flex: 1, minWidth: 200 }}>
          <strong style={{ fontSize: 14 }}>Google Business Profile</strong>
          <div className="muted" style={{ fontSize: 12.5 }}>
            {!conn.configured ? "Not configured on the server (set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)."
              : "Connect your Google account to sync locations & reviews and post to Google. It's free to connect."}
          </div>
        </div>
        {conn.configured && <button data-tour="gbp-connect-btn" className={highlight ? "btn" : "btn-mini"} style={highlight ? { width: "auto", padding: "10px 22px" } : undefined} disabled={busy} onClick={connect}>{busy ? "Redirecting…" : "Connect Google"}</button>}
      </div>
    </>
  );
}

function Stat({ label, value, icon, bg }: { label: string; value: React.ReactNode; icon: string; bg: string }) {
  return (
    <div className="stat-card">
      <div className="ic" style={{ background: bg }}>{icon}</div>
      <div><div className="sc-label">{label}</div><div className="sc-value">{value}</div></div>
    </div>
  );
}

function SentimentChip({ s }: { s: GbpReviewItem["sentiment"] }) {
  if (!s) return null;
  const c = s === "positive" ? { bg: "#e7f7ef", fg: "#0a7d47", t: "😊 Positive" }
    : s === "negative" ? { bg: "#fdecec", fg: "#c53030", t: "😟 Negative" }
    : { bg: "#eef1f2", fg: "#667781", t: "😐 Neutral" };
  return <span style={{ background: c.bg, color: c.fg, fontSize: 10, fontWeight: 700, padding: "2px 8px", borderRadius: 999 }}>{c.t}</span>;
}

function ReplyModal({ review, autoSuggest, onClose, onReplied }: { review: GbpReviewItem; autoSuggest?: boolean; onClose: () => void; onReplied: () => void }) {
  const [text, setText] = useState(review.draft_reply ?? "");
  const [saving, setSaving] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const suggest = useCallback(async () => {
    const token = getToken(); if (!token) return;
    setSuggesting(true); setErr(null); setNote(null);
    try {
      const res = await api.gbp.suggestReply(token, review.id);
      setText(res.draft);
      setNote(res.source === "fallback"
        ? "AI isn't configured — inserted a suggested template. No credits charged."
        : `AI draft inserted.${res.credits != null ? ` ${res.credits} credits left.` : ""} Edit it, then post.`);
    } catch (e) { setErr((e as ApiError).message); } finally { setSuggesting(false); }
  }, [review.id]);

  // Auto-run the AI suggestion when opened via the "✨ AI reply" button.
  useEffect(() => { if (autoSuggest && !review.draft_reply) suggest(); }, [autoSuggest, review.draft_reply, suggest]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const token = getToken(); if (!token) return;
    setSaving(true); setErr(null);
    try { await api.gbp.reply(token, review.id, text); onReplied(); }
    catch (e2) { setErr((e2 as ApiError).message); } finally { setSaving(false); }
  }

  return (
    <div className="msg-info-overlay" onClick={onClose} style={{ zIndex: 200 }}>
      <div className="msg-info-panel" onClick={(e) => e.stopPropagation()} style={{ width: "min(520px, 94vw)", maxWidth: "94vw" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ margin: 0 }}>Reply to {review.author_name ?? "review"}</h2>
          <button className="btn-mini" onClick={onClose}>Close</button>
        </div>
        <div style={{ margin: "10px 0", fontSize: 13, color: "#f6a609", display: "flex", gap: 8, alignItems: "center" }}>{stars(review.rating)} <SentimentChip s={review.sentiment} /></div>
        {review.comment && <p className="muted" style={{ fontSize: 13.5 }}>{review.comment}</p>}
        {err && <div className="error">{err}</div>}
        {note && <div className="panel" style={{ background: "#eef3ff", color: "var(--accent-dark)", fontSize: 12.5, padding: "8px 10px", marginBottom: 8 }}>{note}</div>}
        <form onSubmit={submit}>
          <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 6 }}>
            <button type="button" className="btn-mini" disabled={suggesting} onClick={suggest}>{suggesting ? "Thinking…" : "✨ Suggest with AI"}</button>
          </div>
          <textarea value={text} onChange={(e) => setText(e.target.value)} required rows={4} placeholder="Write a public reply…"
            style={{ width: "100%", padding: "10px 12px", border: "1px solid var(--border)", borderRadius: 10, fontFamily: "inherit", resize: "vertical", marginBottom: 10 }} />
          <button className="btn" disabled={saving} style={{ width: "auto", padding: "11px 24px" }}>{saving ? "Posting…" : "Post reply"}</button>
        </form>
      </div>
    </div>
  );
}
