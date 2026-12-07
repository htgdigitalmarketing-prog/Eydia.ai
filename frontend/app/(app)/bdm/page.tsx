"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type BdmLead, type BdmLeadsResponse } from "@/lib/api";
import { getToken } from "@/lib/auth";
import { PageHeader } from "@/components/PageHeader";
import { LoadingBlock } from "@/components/Preloader";

// Where the signup came from → a readable badge.
const SOURCE_META: Record<string, { label: string; bg: string; fg: string; icon: string }> = {
  HOME: { label: "Home Page", bg: "#eef2ff", fg: "#4338ca", icon: "🏠" },
  GBP: { label: "Google / GBP", bg: "#fef3c7", fg: "#b45309", icon: "⭐" },
  WHATSAPP: { label: "WhatsApp", bg: "#dcfce7", fg: "#15803d", icon: "💬" },
  OTHER: { label: "Other", bg: "#f1f5f9", fg: "#475569", icon: "🔗" },
};

const STATUS_META: Record<string, { label: string; color: string }> = {
  NEW: { label: "New", color: "#2563eb" },
  CONTACTED: { label: "Contacted", color: "#7c3aed" },
  FOLLOW_UP: { label: "Follow-up", color: "#d97706" },
  INTERESTED: { label: "Interested", color: "#0891b2" },
  CONVERTED: { label: "Converted", color: "#16a34a" },
  LOST: { label: "Lost", color: "#dc2626" },
};

function sourceBadge(source: string) {
  const m = SOURCE_META[source] ?? SOURCE_META.OTHER;
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: 5, padding: "3px 9px",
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

// Build a tel: / wa.me friendly number (digits only, keep leading +).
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
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [source, setSource] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");

  // Notes editor (per-lead)
  const [notesFor, setNotesFor] = useState<BdmLead | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);

  const load = useCallback(() => {
    const token = getToken();
    if (!token) return;
    setLoading(true);
    api.bdm.leads(token, { source: source || undefined, status: status || undefined, search: search || undefined })
      .then((res) => { setData(res); setError(null); })
      .catch((err) => setError((err as ApiError).message))
      .finally(() => setLoading(false));
  }, [source, status, search]);

  useEffect(() => {
    const t = setTimeout(load, search ? 300 : 0); // debounce the search box
    return () => clearTimeout(t);
  }, [load, search]);

  async function changeStatus(lead: BdmLead, next: string) {
    const token = getToken();
    if (!token) return;
    try {
      await api.bdm.updateLead(token, lead.id, { status: next });
      setNotice(`${lead.name || "Lead"} → ${STATUS_META[next]?.label ?? next}`);
      load();
    } catch (err) {
      setError((err as ApiError).message);
    }
  }

  async function logCall(lead: BdmLead) {
    const token = getToken();
    if (!token) return;
    try {
      await api.bdm.markContacted(token, lead.id);
      load();
    } catch (err) {
      setError((err as ApiError).message);
    }
  }

  function openNotes(lead: BdmLead) {
    setNotesFor(lead);
    setNoteDraft(lead.notes ?? "");
  }

  async function saveNotes(e: React.FormEvent) {
    e.preventDefault();
    const token = getToken();
    if (!token || !notesFor) return;
    setSavingNote(true);
    try {
      await api.bdm.updateLead(token, notesFor.id, { notes: noteDraft });
      setNotesFor(null);
      load();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSavingNote(false);
    }
  }

  const stats = data?.stats;

  return (
    <div>
      <PageHeader
        title="Leads"
        subtitle="All marketing sign-ups from Home, Google (GBP) and WhatsApp — call and update each lead's status."
        action={<button className="btn" onClick={load} style={{ padding: "8px 16px" }}>↻ Refresh</button>}
      />

      {error && <div className="error" style={{ marginBottom: 12 }}>{error}</div>}
      {notice && (
        <div className="panel" style={{ background: "#e7f7ef", borderColor: "#b6e6cd", color: "#0a7d47", padding: "8px 14px", fontSize: 13, marginBottom: 12 }}>
          {notice}
        </div>
      )}

      {/* Stat cards */}
      {stats && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12, marginBottom: 18 }}>
          <StatCard label="Total leads" value={stats.total} icon="🎯" />
          <StatCard label="New" value={stats.new} icon="🆕" color="#2563eb" />
          <StatCard label="Converted" value={stats.converted} icon="✅" color="#16a34a" />
          <StatCard label="From Home" value={stats.by_source.HOME ?? 0} icon="🏠" />
          <StatCard label="From GBP" value={stats.by_source.GBP ?? 0} icon="⭐" />
          <StatCard label="From WhatsApp" value={stats.by_source.WHATSAPP ?? 0} icon="💬" />
        </div>
      )}

      {/* Filters */}
      <div className="card" style={{ padding: 14, marginBottom: 16, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
        <div className="field" style={{ margin: 0, flex: "1 1 200px" }}>
          <label>Search</label>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, phone or email…" />
        </div>
        <div className="field" style={{ margin: 0, minWidth: 150 }}>
          <label>Source</label>
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">All pages</option>
            {(data?.sources ?? []).map((s) => <option key={s} value={s}>{SOURCE_META[s]?.label ?? s}</option>)}
          </select>
        </div>
        <div className="field" style={{ margin: 0, minWidth: 150 }}>
          <label>Status</label>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {(data?.statuses ?? []).map((s) => <option key={s} value={s}>{STATUS_META[s]?.label ?? s}</option>)}
          </select>
        </div>
      </div>

      {loading && !data ? (
        <LoadingBlock label="Loading leads…" />
      ) : !data || data.leads.length === 0 ? (
        <div className="card" style={{ padding: 40, textAlign: "center", color: "var(--muted)" }}>
          No leads yet. New sign-ups from your marketing pages will appear here.
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          {data.leads.map((lead) => (
            <LeadCard
              key={lead.id}
              lead={lead}
              onCall={() => logCall(lead)}
              onStatus={(s) => changeStatus(lead, s)}
              onNotes={() => openNotes(lead)}
            />
          ))}
        </div>
      )}

      {/* Notes modal */}
      {notesFor && (
        <div className="msg-info-overlay" onClick={() => setNotesFor(null)}>
          <div className="msg-info-panel" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440, width: "100%" }}>
            <form onSubmit={saveNotes} style={{ padding: 18 }}>
              <h3 style={{ margin: "0 0 4px" }}>Notes — {notesFor.name || notesFor.phone || "Lead"}</h3>
              <p className="muted" style={{ fontSize: 13, margin: "0 0 12px" }}>Record what happened on your call.</p>
              <div className="field">
                <textarea value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} rows={5}
                  placeholder="e.g. Spoke to owner — wants a demo next week." style={{ width: "100%" }} />
              </div>
              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
                <button type="button" className="btn-ghost" onClick={() => setNotesFor(null)}>Cancel</button>
                <button className="btn" disabled={savingNote}>{savingNote ? "Saving…" : "Save notes"}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, icon, color }: { label: string; value: number; icon: string; color?: string }) {
  return (
    <div className="card" style={{ padding: "14px 16px" }}>
      <div style={{ fontSize: 13, color: "var(--muted)", display: "flex", alignItems: "center", gap: 6 }}>
        <span>{icon}</span>{label}
      </div>
      <div style={{ fontSize: 26, fontWeight: 800, marginTop: 4, color: color ?? "var(--text)" }}>{value}</div>
    </div>
  );
}

function LeadCard({ lead, onCall, onStatus, onNotes }: {
  lead: BdmLead;
  onCall: () => void;
  onStatus: (s: string) => void;
  onNotes: () => void;
}) {
  const tel = dialHref(lead.phone);
  const wa = waHref(lead.phone);
  const statusColor = STATUS_META[lead.status]?.color ?? "var(--text)";

  return (
    <div className="card" style={{ padding: 16 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-start", justifyContent: "space-between" }}>
        {/* Left: who + where from */}
        <div style={{ minWidth: 0, flex: "1 1 220px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <strong style={{ fontSize: 16 }}>{lead.name || "Unnamed lead"}</strong>
            {sourceBadge(lead.source)}
          </div>
          <div style={{ marginTop: 6, fontSize: 14, color: "var(--text)" }}>
            {lead.phone ? <span style={{ fontWeight: 600 }}>📞 {lead.phone}</span> : <span className="muted">No phone</span>}
            {lead.email && <span className="muted" style={{ marginLeft: 12 }}>✉ {lead.email}</span>}
          </div>
          <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>
            Signed up {fmtDate(lead.created_at)}
            {lead.last_contacted_at && <> · Last called {fmtDate(lead.last_contacted_at)}</>}
          </div>
          {lead.notes && (
            <div style={{ marginTop: 8, fontSize: 13, background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 8, padding: "8px 10px", whiteSpace: "pre-wrap" }}>
              {lead.notes}
            </div>
          )}
        </div>

        {/* Right: actions */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "stretch", minWidth: 180 }}>
          <div style={{ display: "flex", gap: 8 }}>
            {tel ? (
              <a className="btn" href={tel} onClick={onCall} style={{ flex: 1, textAlign: "center", padding: "9px 10px", textDecoration: "none" }}>📞 Call</a>
            ) : (
              <button className="btn" disabled style={{ flex: 1, opacity: .5 }}>No number</button>
            )}
            {wa && (
              <a className="btn-ghost" href={wa} target="_blank" rel="noopener noreferrer" onClick={onCall}
                style={{ flex: 1, textAlign: "center", padding: "9px 10px", textDecoration: "none" }}>💬 WhatsApp</a>
            )}
          </div>
          <label style={{ fontSize: 12, color: "var(--muted)", fontWeight: 600 }}>Status</label>
          <select value={lead.status} onChange={(e) => onStatus(e.target.value)}
            style={{ padding: "8px 10px", borderRadius: 8, border: `1.5px solid ${statusColor}`, color: statusColor, fontWeight: 700 }}>
            {Object.keys(STATUS_META).map((s) => <option key={s} value={s}>{STATUS_META[s].label}</option>)}
          </select>
          <button className="btn-ghost" onClick={onNotes} style={{ padding: "7px 10px", fontSize: 13 }}>📝 {lead.notes ? "Edit notes" : "Add notes"}</button>
        </div>
      </div>
    </div>
  );
}
