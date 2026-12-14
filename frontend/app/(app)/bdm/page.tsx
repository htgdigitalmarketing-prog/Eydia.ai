"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type BdmLead, type BdmLeadsResponse } from "@/lib/api";
import { getToken } from "@/lib/auth";
import { PageHeader } from "@/components/PageHeader";
import { LoadingBlock } from "@/components/Preloader";

// Where the signup came from → a readable badge.
const SOURCE_META: Record<string, { label: string; bg: string; fg: string; icon: string }> = {
  HOME: { label: "Home Page", bg: "#eef2ff", fg: "#4338ca", icon: "🏠" },
  GBP: { label: "Google / GBP", bg: "#fff7e6", fg: "#b45309", icon: "⭐" },
  WHATSAPP: { label: "WhatsApp", bg: "#e7f9ee", fg: "#15803d", icon: "💬" },
  OTHER: { label: "Other", bg: "#f1f5f9", fg: "#475569", icon: "🔗" },
};

const STATUS_META: Record<string, { label: string; color: string; bg: string }> = {
  NEW: { label: "New", color: "#2563eb", bg: "#eaf1ff" },
  CONTACTED: { label: "Contacted", color: "#7c3aed", bg: "#f2ebff" },
  FOLLOW_UP: { label: "Follow-up", color: "#d97706", bg: "#fff4e3" },
  INTERESTED: { label: "Interested", color: "#0891b2", bg: "#e4f8fb" },
  CONVERTED: { label: "Converted", color: "#16a34a", bg: "#e7f9ee" },
  LOST: { label: "Lost", color: "#dc2626", bg: "#fdecec" },
};

function sourceBadge(source: string) {
  const m = SOURCE_META[source] ?? SOURCE_META.OTHER;
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: 5, padding: "3px 10px",
      borderRadius: 999, fontSize: 12, fontWeight: 700, background: m.bg, color: m.fg,
    }}>
      <span>{m.icon}</span>{m.label}
    </span>
  );
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  } catch { return "—"; }
}

// Format a Date for an <input type="datetime-local"> value (local time).
function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
// Default next follow-up suggestion: tomorrow at 10:00.
function defaultFollow(): Date {
  const d = new Date(Date.now() + 24 * 3600_000);
  d.setHours(10, 0, 0, 0);
  return d;
}
function followOverdue(iso: string | null): boolean {
  return !!iso && new Date(iso).getTime() < Date.now();
}

function initialsOf(lead: BdmLead): string {
  const base = (lead.name || lead.email || lead.phone || "?").trim();
  const parts = base.split(/\s+/).filter(Boolean);
  const two = parts.length >= 2 ? parts[0][0] + parts[1][0] : base.slice(0, 2);
  return two.toUpperCase();
}

function dialHref(phone: string | null): string | null {
  if (!phone) return null;
  const clean = phone.replace(/[^\d+]/g, "");
  return clean ? `tel:${clean}` : null;
}
function waHref(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  return digits ? `https://wa.me/${digits}` : null;
}

export default function BdmLeadsPage() {
  const [data, setData] = useState<BdmLeadsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [source, setSource] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");

  const [notesFor, setNotesFor] = useState<BdmLead | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);

  const [followFor, setFollowFor] = useState<BdmLead | null>(null);
  const [followDraft, setFollowDraft] = useState("");
  const [savingFollow, setSavingFollow] = useState(false);

  const load = useCallback(() => {
    const token = getToken();
    if (!token) return;
    setLoading(true);
    api.bdm.leads(token, { source: source || undefined, status: status || undefined, search: search || undefined })
      .then((res) => { setData(res); setError(null); })
      .catch((err) => setError(err as ApiError))
      .finally(() => setLoading(false));
  }, [source, status, search]);

  useEffect(() => {
    const t = setTimeout(load, search ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, search]);

  async function changeStatus(lead: BdmLead, next: string) {
    // Choosing "Follow-up" opens the date/time picker so a next follow-up is set.
    if (next === "FOLLOW_UP") { openFollow({ ...lead, status: "FOLLOW_UP" }); return; }
    const token = getToken();
    if (!token) return;
    setBusyId(lead.id);
    try {
      await api.bdm.updateLead(token, lead.id, { status: next });
      setNotice(`${lead.name || "Lead"} → ${STATUS_META[next]?.label ?? next}`);
      load();
    } catch (err) { setError(err as ApiError); }
    finally { setBusyId(null); }
  }

  function openFollow(lead: BdmLead) {
    setFollowFor(lead);
    setFollowDraft(lead.follow_up_at ? toLocalInput(new Date(lead.follow_up_at)) : toLocalInput(defaultFollow()));
  }

  async function saveFollow(e: React.FormEvent) {
    e.preventDefault();
    const token = getToken();
    if (!token || !followFor) return;
    setSavingFollow(true);
    try {
      const iso = followDraft ? new Date(followDraft).toISOString() : null;
      // Setting a follow-up also moves the lead into the Follow-up stage.
      await api.bdm.updateLead(token, followFor.id, { follow_up_at: iso, status: "FOLLOW_UP" });
      setNotice(iso ? `Follow-up set for ${followFor.name || "lead"} — ${fmtDate(iso)}` : "Follow-up cleared.");
      setFollowFor(null);
      load();
    } catch (err) { setError(err as ApiError); }
    finally { setSavingFollow(false); }
  }

  async function clearFollow() {
    const token = getToken();
    if (!token || !followFor) return;
    setSavingFollow(true);
    try {
      await api.bdm.updateLead(token, followFor.id, { follow_up_at: null });
      setFollowFor(null);
      load();
    } catch (err) { setError(err as ApiError); }
    finally { setSavingFollow(false); }
  }

  async function logCall(lead: BdmLead) {
    const token = getToken();
    if (!token) return;
    try { await api.bdm.markContacted(token, lead.id); load(); }
    catch (err) { setError(err as ApiError); }
  }

  function openNotes(lead: BdmLead) { setNotesFor(lead); setNoteDraft(lead.notes ?? ""); }

  async function saveNotes(e: React.FormEvent) {
    e.preventDefault();
    const token = getToken();
    if (!token || !notesFor) return;
    setSavingNote(true);
    try {
      await api.bdm.updateLead(token, notesFor.id, { notes: noteDraft });
      setNotesFor(null);
      load();
    } catch (err) { setError(err as ApiError); }
    finally { setSavingNote(false); }
  }

  const stats = data?.stats;
  const notFound = error?.status === 404;

  return (
    <div>
      <PageHeader
        title="Leads"
        subtitle="All marketing sign-ups from Home, Google (GBP) and WhatsApp — call and update each lead's status."
        action={<button className="btn" onClick={load} style={{ padding: "9px 18px" }}>↻ Refresh</button>}
      />

      {error && (
        notFound ? (
          <div className="panel" style={{ padding: "14px 16px", marginBottom: 16, background: "#fff7e6", borderColor: "#f5d99b", color: "#92600a" }}>
            <strong>Lead desk is almost ready.</strong> The backend for this page isn&apos;t live yet — run the latest
            deploy (<code>git pull</code> + <code>deploy.sh</code>) so the leads API and database table are created.
          </div>
        ) : (
          <div className="error" style={{ marginBottom: 16 }}>{error.message}</div>
        )
      )}
      {notice && (
        <div className="panel" style={{ background: "#e7f9ee", borderColor: "#b6e6cd", color: "#0a7d47", padding: "9px 14px", fontSize: 13.5, marginBottom: 16, display: "flex", alignItems: "center", gap: 8 }}>
          <span>✓</span>{notice}
        </div>
      )}

      {/* Stat cards */}
      {stats && (
        <div className="stat-cards">
          <Stat label="Total leads" value={stats.total} icon="🎯" bg="linear-gradient(135deg,#7b2ff7,#3b5be0)" />
          <Stat label="New" value={stats.new} icon="🆕" bg="linear-gradient(135deg,#3b82f6,#2563eb)" />
          <Stat label="Converted" value={stats.converted} icon="✅" bg="linear-gradient(135deg,#22c55e,#15803d)" />
          <Stat label="From Home" value={stats.by_source.HOME ?? 0} icon="🏠" bg="linear-gradient(135deg,#6366f1,#4338ca)" />
          <Stat label="From GBP" value={stats.by_source.GBP ?? 0} icon="⭐" bg="linear-gradient(135deg,#f59e0b,#d97706)" />
          <Stat label="From WhatsApp" value={stats.by_source.WHATSAPP ?? 0} icon="💬" bg="linear-gradient(135deg,#34d399,#059669)" />
        </div>
      )}

      {/* Status pills (quick filter) */}
      {data && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
          <StatusPill active={status === ""} onClick={() => setStatus("")} label="All" count={stats?.total} color="var(--accent)" bg="#eef0ff" />
          {data.statuses.map((s) => (
            <StatusPill key={s} active={status === s} onClick={() => setStatus(status === s ? "" : s)}
              label={STATUS_META[s]?.label ?? s} count={stats?.by_status[s]} color={STATUS_META[s]?.color ?? "#475569"} bg={STATUS_META[s]?.bg ?? "#f1f5f9"} />
          ))}
        </div>
      )}

      {/* Search + source filter */}
      <div className="panel" style={{ padding: 14, marginBottom: 16, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
        <div className="field" style={{ margin: 0, flex: "1 1 220px" }}>
          <label>Search</label>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="🔍 Name, phone or email…" />
        </div>
        <div className="field" style={{ margin: 0, minWidth: 170 }}>
          <label>Came from</label>
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">All pages</option>
            {(data?.sources ?? []).map((s) => <option key={s} value={s}>{SOURCE_META[s]?.label ?? s}</option>)}
          </select>
        </div>
      </div>

      {loading && !data ? (
        <LoadingBlock label="Loading leads…" />
      ) : notFound ? null : !data || data.leads.length === 0 ? (
        <div className="panel" style={{ padding: "48px 24px", textAlign: "center" }}>
          <div style={{ fontSize: 44, marginBottom: 10 }}>🎯</div>
          <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 4 }}>No leads yet</div>
          <div className="muted" style={{ fontSize: 14 }}>New sign-ups from your marketing pages will land here automatically.</div>
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          {data.leads.map((lead) => (
            <LeadCard
              key={lead.id}
              lead={lead}
              busy={busyId === lead.id}
              onCall={() => logCall(lead)}
              onStatus={(s) => changeStatus(lead, s)}
              onNotes={() => openNotes(lead)}
              onFollow={() => openFollow(lead)}
            />
          ))}
        </div>
      )}

      {/* Notes modal */}
      {notesFor && (
        <div className="msg-info-overlay" onClick={() => setNotesFor(null)}>
          <div className="msg-info-panel" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440, width: "100%" }}>
            <form onSubmit={saveNotes} style={{ padding: 20 }}>
              <h3 style={{ margin: "0 0 4px" }}>📝 Notes — {notesFor.name || notesFor.phone || "Lead"}</h3>
              <p className="muted" style={{ fontSize: 13, margin: "0 0 14px" }}>Record what happened on your call.</p>
              <div className="field">
                <textarea value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} rows={5}
                  placeholder="e.g. Spoke to owner — wants a demo next week." style={{ width: "100%" }} />
              </div>
              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
                <button type="button" className="btn-mini" onClick={() => setNotesFor(null)}>Cancel</button>
                <button className="btn" disabled={savingNote} style={{ padding: "9px 18px" }}>{savingNote ? "Saving…" : "Save notes"}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Follow-up date & time picker */}
      {followFor && (
        <div className="msg-info-overlay" onClick={() => setFollowFor(null)}>
          <div className="msg-info-panel" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420, width: "100%" }}>
            <form onSubmit={saveFollow} style={{ padding: 20 }}>
              <h3 style={{ margin: "0 0 4px" }}>📅 Schedule follow-up — {followFor.name || followFor.phone || "Lead"}</h3>
              <p className="muted" style={{ fontSize: 13, margin: "0 0 14px" }}>Pick the next date &amp; time to call this lead back.</p>
              <div className="field">
                <label>Next follow-up</label>
                <input type="datetime-local" value={followDraft} onChange={(e) => setFollowDraft(e.target.value)}
                  min={toLocalInput(new Date())} required
                  style={{ width: "100%", padding: "10px 12px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 14 }} />
              </div>
              <div style={{ display: "flex", gap: 10, justifyContent: "space-between", alignItems: "center" }}>
                {followFor.follow_up_at
                  ? <button type="button" className="btn-mini" style={{ color: "#c53030" }} disabled={savingFollow} onClick={clearFollow}>Clear follow-up</button>
                  : <span />}
                <div style={{ display: "flex", gap: 10 }}>
                  <button type="button" className="btn-mini" onClick={() => setFollowFor(null)}>Cancel</button>
                  <button className="btn" disabled={savingFollow || !followDraft} style={{ padding: "9px 18px" }}>{savingFollow ? "Saving…" : "Set follow-up"}</button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, icon, bg }: { label: string; value: React.ReactNode; icon: string; bg: string }) {
  return (
    <div className="stat-card">
      <div className="ic" style={{ background: bg, color: "#fff" }}>{icon}</div>
      <div><div className="sc-label">{label}</div><div className="sc-value">{value}</div></div>
    </div>
  );
}

function StatusPill({ active, onClick, label, count, color, bg }: {
  active: boolean; onClick: () => void; label: string; count?: number; color: string; bg: string;
}) {
  return (
    <button onClick={onClick} style={{
      display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 13px", borderRadius: 999,
      fontSize: 13, fontWeight: 700, cursor: "pointer", transition: "all .15s",
      border: `1.5px solid ${active ? color : "var(--border)"}`,
      background: active ? bg : "var(--card)", color: active ? color : "var(--muted)",
    }}>
      {label}
      {typeof count === "number" && (
        <span style={{ fontSize: 11, fontWeight: 800, padding: "1px 7px", borderRadius: 999, background: active ? color : "var(--border)", color: active ? "#fff" : "var(--muted)" }}>{count}</span>
      )}
    </button>
  );
}

function LeadCard({ lead, busy, onCall, onStatus, onNotes, onFollow }: {
  lead: BdmLead;
  busy: boolean;
  onCall: () => void;
  onStatus: (s: string) => void;
  onNotes: () => void;
  onFollow: () => void;
}) {
  const tel = dialHref(lead.phone);
  const wa = waHref(lead.phone);
  const sm = STATUS_META[lead.status] ?? { color: "var(--text)", bg: "#f1f5f9", label: lead.status };

  return (
    <div className="panel" style={{ padding: 0, marginBottom: 0, overflow: "hidden", borderLeft: `4px solid ${sm.color}` }}>
      <div style={{ padding: 16, display: "flex", flexWrap: "wrap", gap: 14, alignItems: "flex-start", justifyContent: "space-between" }}>
        {/* Left: avatar + who + where from */}
        <div style={{ display: "flex", gap: 12, minWidth: 0, flex: "1 1 240px" }}>
          <div style={{
            width: 46, height: 46, borderRadius: 12, flexShrink: 0, display: "grid", placeItems: "center",
            background: "var(--brand-grad)", color: "#fff", fontWeight: 800, fontSize: 16,
          }}>{initialsOf(lead)}</div>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <strong style={{ fontSize: 16 }}>{lead.name || "Unnamed lead"}</strong>
              {sourceBadge(lead.source)}
            </div>
            <div style={{ marginTop: 5, fontSize: 14, display: "flex", flexWrap: "wrap", gap: "2px 14px" }}>
              {lead.phone ? <span style={{ fontWeight: 600 }}>📞 {lead.phone}</span> : <span className="muted">No phone</span>}
              {lead.email && <span className="muted">✉ {lead.email}</span>}
            </div>
            <div className="muted" style={{ fontSize: 12.5, marginTop: 5 }}>
              🕒 Signed up {fmtDate(lead.created_at)}
              {lead.last_contacted_at && <> · 📞 Last called {fmtDate(lead.last_contacted_at)}</>}
            </div>
            {lead.follow_up_at && (
              <div style={{
                marginTop: 6, display: "inline-flex", alignItems: "center", gap: 6, padding: "3px 10px", borderRadius: 999, fontSize: 12, fontWeight: 700,
                background: followOverdue(lead.follow_up_at) ? "#fdecec" : "#fff4e3",
                color: followOverdue(lead.follow_up_at) ? "#dc2626" : "#b45309",
              }}>
                {followOverdue(lead.follow_up_at) ? "⚠ Follow-up due" : "📅 Follow-up"} {fmtDate(lead.follow_up_at)}
              </div>
            )}
            {lead.notes && (
              <div style={{ marginTop: 9, fontSize: 13, background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 10, padding: "8px 11px", whiteSpace: "pre-wrap" }}>
                📝 {lead.notes}
              </div>
            )}
          </div>
        </div>

        {/* Right: actions */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "stretch", minWidth: 190, flex: "0 1 auto" }}>
          <div style={{ display: "flex", gap: 8 }}>
            {tel ? (
              <a className="btn" href={tel} onClick={onCall} style={{ flex: 1, textAlign: "center", padding: "9px 10px", textDecoration: "none", fontSize: 14 }}>📞 Call</a>
            ) : (
              <button className="btn" disabled style={{ flex: 1, opacity: .5 }}>No number</button>
            )}
            {wa && (
              <a className="btn-mini" href={wa} target="_blank" rel="noopener noreferrer" onClick={onCall}
                style={{ flex: 1, textAlign: "center", padding: "9px 10px", textDecoration: "none", background: "#e7f9ee", color: "#15803d", borderColor: "#b6e6cd" }}>💬 WhatsApp</a>
            )}
          </div>
          <div style={{ position: "relative" }}>
            <select value={lead.status} disabled={busy} onChange={(e) => onStatus(e.target.value)}
              aria-label="Lead status"
              style={{ width: "100%", padding: "9px 12px", borderRadius: 10, border: `1.5px solid ${sm.color}`, background: sm.bg, color: sm.color, fontWeight: 700, cursor: "pointer", appearance: "none", WebkitAppearance: "none" }}>
              {Object.keys(STATUS_META).map((s) => <option key={s} value={s} style={{ color: "var(--text)", background: "var(--card)" }}>{STATUS_META[s].label}</option>)}
            </select>
            <span style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)", pointerEvents: "none", color: sm.color, fontSize: 11 }}>▼</span>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn-mini" onClick={onFollow} style={{ flex: 1, padding: "8px 10px", fontSize: 13 }}>📅 {lead.follow_up_at ? "Reschedule" : "Follow-up"}</button>
            <button className="btn-mini" onClick={onNotes} style={{ flex: 1, padding: "8px 10px", fontSize: 13 }}>📝 {lead.notes ? "Edit notes" : "Notes"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
