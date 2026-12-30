"use client";

import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { api, ApiError, GbpAutomationResponse, GbpAutomationSettings } from "@/lib/api";
import { getToken } from "@/lib/auth";
import { getActiveLocationId } from "@/lib/activeLocation";
import { ActiveLocationBanner } from "@/components/ActiveLocationBanner";

const FEATURES: { key: keyof GbpAutomationSettings; title: string; desc: string; icon: string }[] = [
  { key: "auto_review_replies", title: "AI Review Replies", desc: "Automatically draft & post warm, professional replies to new customer reviews.", icon: "💬" },
  { key: "auto_posts", title: "Auto Post Scheduling", desc: "Keep your profile active — AI writes & schedules Google posts at your chosen cadence.", icon: "📝" },
  { key: "auto_photos", title: "AI Photo Generation", desc: "Attach an AI-generated image to each scheduled post automatically.", icon: "🖼️" },
  { key: "qr_review_assist", title: "QR Review Assistant", desc: "A scan-to-review page where AI helps customers write their Google review in seconds.", icon: "📱" },
];

export default function GbpAutomationPage() {
  // Freemium: automation is visible to explore; enabling/running it is gated
  // server-side and prompts an upgrade via the global UpgradeModal.
  return <Dashboard />;
}

function Dashboard() {
  const [data, setData] = useState<GbpAutomationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const activeLoc = getActiveLocationId() ?? undefined;

  const load = useCallback(async () => {
    const token = getToken(); if (!token) return;
    setLoading(true);
    try { setData(await api.gbp.automation(token, activeLoc)); }
    catch (e) { setError((e as ApiError).message); }
    finally { setLoading(false); }
  }, [activeLoc]);
  useEffect(() => { load(); }, [load]);

  const a = data?.automation;
  const assistUrl = data?.assist_url || data?.assist_url_preview || "";

  useEffect(() => {
    if (!assistUrl) { setQr(null); return; }
    let alive = true;
    import("qrcode").then((QR) => QR.toDataURL(assistUrl, { margin: 1, width: 240 })
      .then((d) => { if (alive) setQr(d); }).catch(() => setQr(null))).catch(() => setQr(null));
    return () => { alive = false; };
  }, [assistUrl]);

  async function patch(body: Partial<GbpAutomationSettings>, label: string) {
    const token = getToken(); if (!token) return;
    setSaving(label); setError(null); setNotice(null);
    try {
      const res = await api.gbp.updateAutomation(token, body, activeLoc);
      setData(res);
      setNotice(res.message);
      setTimeout(() => setNotice(null), 2500);
    } catch (e) { setError((e as ApiError).message); }
    finally { setSaving(null); }
  }

  async function patchBrand(fields: Record<string, string>, label: string) {
    const token = getToken(); if (!token) return;
    setSaving(label); setError(null); setNotice(null);
    try {
      const res = await api.gbp.updateAutomation(token, { brand: { ...(data?.brand ?? {}), ...fields } }, activeLoc);
      setData(res);
      setNotice("Brand kit saved.");
      setTimeout(() => setNotice(null), 2500);
    } catch (e) { setError((e as ApiError).message); }
    finally { setSaving(null); }
  }

  async function uploadLogo(file: File) {
    const token = getToken(); if (!token) return;
    setSaving("logo"); setError(null);
    try {
      const r = await api.gbp.uploadImage(token, file);
      await patchBrand({ logo_url: r.url, logo_path: r.path }, "logo");
    } catch (e) { setError((e as ApiError).message); setSaving(null); }
  }

  async function runNow() {
    const token = getToken(); if (!token) return;
    setSaving("run"); setError(null); setNotice(null);
    try {
      const res = await api.gbp.runAutomationsNow(token, activeLoc);
      setData(res);
      setNotice(res.message);
      setTimeout(() => setNotice(null), 6000);
    } catch (e) { setError((e as ApiError).message); }
    finally { setSaving(null); }
  }

  function copyAssist() {
    if (!assistUrl) return;
    navigator.clipboard?.writeText(assistUrl).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); }).catch(() => {});
  }

  if (loading) {
    return <div><PageHeader title="Automation" subtitle="AI runs your Google Business Profile on autopilot." /><div className="loading-block"><span className="spinner" /><span>Loading…</span></div></div>;
  }
  if (!a) {
    return (
      <div>
        <PageHeader title="Automation" subtitle="AI runs your Google Business Profile on autopilot." />
        <ActiveLocationBanner module="Automation" />
        {error && <div className="error" style={{ marginBottom: 12 }}>{error}</div>}
        <div className="panel" style={{ textAlign: "center", padding: 28 }}>
          <p className="muted">Couldn&apos;t load automation settings.</p>
          <button className="btn-mini" onClick={() => load()}>Retry</button>
        </div>
      </div>
    );
  }

  const activeCount = FEATURES.filter((f) => a[f.key]).length;

  return (
    <div>
      <PageHeader
        title="Automation"
        subtitle="Switch on the AI features that run your Google Business Profile automatically — reviews, posts, photos and reviews-via-QR."
      />

      <ActiveLocationBanner module="Automation" />

      {error && <div className="error">{error}</div>}
      {notice && <div className="panel" style={{ background: "#e7f7ef", color: "#0a7d47", marginBottom: 16 }}>{notice}</div>}

      {!data?.has_location && (
        <div className="panel" style={{ background: "#fff4e5", color: "#8a5a00", marginBottom: 16 }}>
          No Google Business Profile location yet. Connect & sync Google (Reviews → Connect) or add Business Info first — then automation has something to work with.
        </div>
      )}

      <div className="panel" style={{ marginBottom: 16, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", borderLeft: "4px solid var(--accent)" }}>
        <div style={{ fontSize: 26 }}>⚡</div>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontWeight: 700 }}>{activeCount} of {FEATURES.length} automations active{data?.business ? ` · ${data.business}` : ""}</div>
          <div className="muted" style={{ fontSize: 12.5 }}>
            {a.last_run_at ? `Last run ${new Date(a.last_run_at).toLocaleString()}` : "Automations run in the background once enabled."}
          </div>
        </div>
        {activeCount > 0 && data?.has_location && (
          <button className="btn-primary" disabled={saving === "run"} onClick={runNow}>
            {saving === "run" ? "Running…" : "⚡ Run now"}
          </button>
        )}
      </div>
      <p className="muted" style={{ fontSize: 12, marginTop: -8, marginBottom: 16 }}>
        Automations run on a schedule on the server. Use <strong>Run now</strong> to generate replies &amp; posts
        immediately and confirm everything works. (Your host must run the hourly scheduler cron for it to run on its own.)
      </p>

      {/* Feature toggles */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(290px, 1fr))", gap: 14 }}>
        {FEATURES.map((f) => {
          const on = !!a[f.key];
          return (
            <div key={f.key} className="panel" style={{ display: "flex", gap: 12 }}>
              <div style={{ fontSize: 24, lineHeight: 1 }}>{f.icon}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <h3 style={{ margin: 0, fontSize: 15 }}>{f.title}</h3>
                  <Toggle on={on} busy={saving === f.key} onChange={(v) => patch({ [f.key]: v } as Partial<GbpAutomationSettings>, f.key)} />
                </div>
                <p className="muted" style={{ margin: "6px 0 0", fontSize: 12.5 }}>{f.desc}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Content strategy */}
      <div className="panel" style={{ marginTop: 16, maxWidth: 640 }}>
        <h3 style={{ marginTop: 0 }}>Content strategy</h3>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
          <div className="field" style={{ flex: 1, minWidth: 180 }}>
            <label>Posts per week <span className="muted" style={{ fontWeight: 400 }}>(AI content plan)</span></label>
            <input type="number" min={1} max={14} defaultValue={a.posts_per_week ?? 2}
              onBlur={(e) => { const cur = a.posts_per_week ?? 2; const v = Number(e.target.value) || cur; if (v !== cur) patch({ posts_per_week: v }, "ppw"); }} />
            <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>Default 2 — the plan won&apos;t schedule more than this many posts in a week.</div>
          </div>
          <div className="field" style={{ flex: 1, minWidth: 180 }}>
            <label>Keep scheduled posts</label>
            <input type="number" min={1} max={12} defaultValue={a.post_queue_target}
              onBlur={(e) => { const v = Number(e.target.value) || a.post_queue_target; if (v !== a.post_queue_target) patch({ post_queue_target: v }, "target"); }} />
            <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>How many upcoming posts to keep queued.</div>
          </div>
        </div>
        <div className="field">
          <label>Reply tone</label>
          <input defaultValue={a.reply_tone}
            onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== a.reply_tone) patch({ reply_tone: v }, "tone"); }}
            placeholder="warm, friendly and professional" />
        </div>
        <p className="muted" style={{ fontSize: 11.5 }}>Changes save automatically when you click away.</p>
      </div>

      {/* Brand kit — branded post images */}
      <div className="panel" style={{ marginTop: 16, maxWidth: 640, borderLeft: "4px solid #16b6f2" }}>
        <h3 style={{ marginTop: 0 }}>🎨 Brand Kit <span className="muted" style={{ fontSize: 12, fontWeight: 400 }}>(for AI post images)</span></h3>
        <p className="muted" style={{ marginTop: 0, fontSize: 12.5, maxWidth: 580 }}>
          Add your logo, colours and contact details. AI then creates <strong>branded, square marketing-style post images</strong> (headline + icons + your logo), like a design agency — instead of plain photos.
        </p>
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "flex-start" }}>
          <div style={{ textAlign: "center" }}>
            <div style={{ width: 96, height: 96, borderRadius: 14, border: "1px dashed var(--border)", display: "grid", placeItems: "center", overflow: "hidden", background: "#fff", marginBottom: 6 }}>
              {data?.brand?.logo_url
                ? <img src={data.brand.logo_url} alt="logo" style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />
                : <span className="muted" style={{ fontSize: 11 }}>No logo</span>}
            </div>
            <label className="btn-mini" style={{ cursor: "pointer" }}>
              {saving === "logo" ? "Uploading…" : "Upload logo"}
              <input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadLogo(f); }} />
            </label>
          </div>
          <div style={{ flex: 1, minWidth: 240 }}>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              <div className="field" style={{ flex: 1, minWidth: 110 }}>
                <label>Primary colour</label>
                <input type="color" defaultValue={data?.brand?.primary_color || "#e8622d"}
                  onBlur={(e) => patchBrand({ primary_color: e.target.value }, "brand")} style={{ height: 38, padding: 2 }} />
              </div>
              <div className="field" style={{ flex: 1, minWidth: 110 }}>
                <label>Secondary colour</label>
                <input type="color" defaultValue={data?.brand?.secondary_color || "#2160ef"}
                  onBlur={(e) => patchBrand({ secondary_color: e.target.value }, "brand")} style={{ height: 38, padding: 2 }} />
              </div>
            </div>
            <div className="field"><label>Tagline</label>
              <input defaultValue={data?.brand?.tagline || ""} placeholder="Your growth, our digital expertise"
                onBlur={(e) => { const v = e.target.value.trim(); if (v !== (data?.brand?.tagline || "")) patchBrand({ tagline: v }, "brand"); }} /></div>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              <div className="field" style={{ flex: 1, minWidth: 140 }}><label>Phone</label>
                <input defaultValue={data?.brand?.phone || ""} placeholder="+91 …"
                  onBlur={(e) => { const v = e.target.value.trim(); if (v !== (data?.brand?.phone || "")) patchBrand({ phone: v }, "brand"); }} /></div>
              <div className="field" style={{ flex: 1, minWidth: 140 }}><label>Website</label>
                <input defaultValue={data?.brand?.website || ""} placeholder="www.heltog.com"
                  onBlur={(e) => { const v = e.target.value.trim(); if (v !== (data?.brand?.website || "")) patchBrand({ website: v }, "brand"); }} /></div>
            </div>
            <div className="field"><label>Email</label>
              <input defaultValue={data?.brand?.email || ""} placeholder="info@heltog.com"
                onBlur={(e) => { const v = e.target.value.trim(); if (v !== (data?.brand?.email || "")) patchBrand({ email: v }, "brand"); }} /></div>
          </div>
        </div>
        <div className="field" style={{ marginTop: 14 }}>
          <label>Image style prompt <span className="muted" style={{ fontWeight: 400 }}>(optional — tell AI what kind of images to make)</span></label>
          <textarea defaultValue={data?.brand?.image_prompt || ""} rows={3}
            placeholder="e.g. festive Indian style with warm colours and diyas; real people, no cartoons; put the product in focus…"
            onBlur={(e) => { const v = e.target.value.trim(); if (v !== (data?.brand?.image_prompt || "")) patchBrand({ image_prompt: v }, "brand"); }}
            style={{ width: "100%", padding: "10px 12px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 13, resize: "vertical" }} />
          <p className="muted" style={{ fontSize: 11.5, margin: "4px 0 0" }}>This guides every AI-generated post image for this business (theme, mood, subject). Leave blank for automatic variety.</p>
        </div>
        <p className="muted" style={{ fontSize: 11.5, marginBottom: 0 }}>Saved automatically. Next time you run <strong>AI content plan</strong> or auto-posts, images use this brand kit.</p>
      </div>

      {/* QR review assistant */}
      <div className="panel" style={{ marginTop: 16, borderLeft: "4px solid var(--brand-grad-end, #ad17e6)" }}>
        <h3 style={{ marginTop: 0 }}>📱 QR Review Assistant</h3>
        <p className="muted" style={{ marginTop: 0, fontSize: 13, maxWidth: 620 }}>
          Print this QR at your counter. A customer scans it, taps their star rating, and AI drafts a natural review they can tweak, copy and post on Google — in seconds.
        </p>
        {!a.qr_review_assist && (
          <div className="muted" style={{ fontSize: 12.5, marginBottom: 12 }}>Turn on <strong>QR Review Assistant</strong> above to share this with customers. (Preview shown below.)</div>
        )}
        {!data?.review_url && (
          <div className="panel" style={{ background: "#fff4e5", color: "#8a5a00", fontSize: 12.5 }}>
            Add your Google review link in <strong>Business Info → Get more reviews</strong> first, then the QR will point customers to the right place.
          </div>
        )}
        {assistUrl && (
          <div style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "flex-start", marginTop: 6 }}>
            <div style={{ textAlign: "center" }}>
              {qr ? <img src={qr} alt="Review QR" width={176} height={176} style={{ border: "1px solid var(--border)", borderRadius: 12, background: "#fff" }} />
                  : <div style={{ width: 176, height: 176, border: "1px dashed var(--border)", borderRadius: 12, display: "grid", placeItems: "center", color: "var(--muted)" }}>…</div>}
              {qr && <div><a className="btn-mini" href={qr} download="review-qr.png" style={{ textDecoration: "none", marginTop: 8, display: "inline-block" }}>Download QR</a></div>}
            </div>
            <div style={{ flex: "1 1 280px", minWidth: 260 }}>
              <div className="field"><label>Review-assist link</label>
                <div style={{ display: "flex", gap: 8 }}>
                  <input readOnly value={assistUrl} style={{ flex: 1, minWidth: 0 }} />
                  <button className="btn" style={{ width: "auto", flex: "0 0 auto", padding: "0 16px" }} onClick={copyAssist}>{copied ? "✓" : "Copy"}</button>
                </div>
              </div>
              <a className="btn-mini" href={assistUrl} target="_blank" rel="noreferrer" style={{ textDecoration: "none" }}>Open preview ↗</a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Toggle({ on, busy, onChange }: { on: boolean; busy: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={busy} onClick={() => onChange(!on)}
      style={{
        width: 46, height: 26, borderRadius: 999, border: "none", cursor: busy ? "wait" : "pointer", position: "relative",
        background: on ? "var(--accent)" : "#cbd2e0", transition: "background .15s", flexShrink: 0, opacity: busy ? 0.6 : 1,
      }}>
      <span style={{ position: "absolute", top: 3, left: on ? 23 : 3, width: 20, height: 20, borderRadius: "50%", background: "#fff", transition: "left .15s", boxShadow: "0 1px 3px rgba(0,0,0,.25)" }} />
    </button>
  );
}
