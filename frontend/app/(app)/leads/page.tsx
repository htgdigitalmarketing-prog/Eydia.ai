"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useUser } from "@/lib/user-context";
import { AccessDenied, hasFeature } from "@/components/PlanGate";
import { PageHeader } from "@/components/PageHeader";
import { api, ApiError, GoogleLeadConnection, LeadConnection, LeadItem, LeadsResponse } from "@/lib/api";
import { getToken } from "@/lib/auth";

const SOURCE_META: Record<string, { label: string; color: string; icon: string }> = {
  GOOGLE: { label: "Google", color: "#4285F4", icon: "🔎" },
  META: { label: "Meta", color: "#1877F2", icon: "📘" },
  WHATSAPP: { label: "WhatsApp", color: "#25D366", icon: "💬" },
  WEBSITE: { label: "Website", color: "#6d5efc", icon: "🌐" },
  MANUAL: { label: "Manual", color: "#667781", icon: "✍️" },
};
const STAGE_LABEL: Record<string, string> = {
  NEW: "New", CONTACTED: "Contacted", FOLLOW_UP: "Follow-up", APPOINTMENT: "Appointment", CONVERTED: "Converted", LOST: "Lost",
};
// Stage-entry colour accents for the Kanban columns.
const STAGE_COLOR: Record<string, string> = {
  NEW: "#6366f1", CONTACTED: "#0ea5e9", FOLLOW_UP: "#f59e0b", APPOINTMENT: "#8b5cf6", CONVERTED: "#0a7d47", LOST: "#94a3b8",
};
const inr = (n: number) => "₹" + n.toLocaleString("en-IN");

// ── Lead scoring → temperature (PDF: Hot ≥70, Warm 40–69, Cold <40) ──────────
type Temp = { key: "hot" | "warm" | "cold"; label: string; color: string; bg: string; icon: string };
const TEMPS: Record<Temp["key"], Temp> = {
  hot: { key: "hot", label: "Hot", color: "#e11d48", bg: "#ffe4e6", icon: "🔥" },
  warm: { key: "warm", label: "Warm", color: "#d97706", bg: "#fff4e6", icon: "🌤️" },
  cold: { key: "cold", label: "Cold", color: "#2563eb", bg: "#eaf1fe", icon: "❄️" },
};
function tempOf(score: number): Temp {
  return score >= 70 ? TEMPS.hot : score >= 40 ? TEMPS.warm : TEMPS.cold;
}

// Hot leads carry a 15-minute call SLA from capture. Once first contact is
// logged (last_contacted_at) or the lead progresses past Contacted, the SLA is
// met; until then we count down and flag a breach.
const SLA_MINUTES = 15;
const ENGAGED_STAGES = ["FOLLOW_UP", "APPOINTMENT", "CONVERTED", "LOST"];
type Sla = { active: boolean; met: boolean; breach: boolean; dueAt: number; respondedMs: number | null };
function slaInfo(lead: LeadItem): Sla | null {
  if (tempOf(lead.score).key !== "hot") return null;
  if (!lead.created_at) return null;
  const created = new Date(lead.created_at).getTime();
  const dueAt = created + SLA_MINUTES * 60_000;
  const responded = lead.last_contacted_at ? new Date(lead.last_contacted_at).getTime() : null;
  const engaged = responded != null || ENGAGED_STAGES.includes(lead.stage);
  if (engaged) {
    const respondedMs = responded != null ? responded - created : null;
    const breach = respondedMs != null ? respondedMs > SLA_MINUTES * 60_000 : false;
    return { active: false, met: !breach, breach, dueAt, respondedMs };
  }
  return { active: true, met: false, breach: Date.now() > dueAt, dueAt, respondedMs: null };
}

function useNow(on: boolean, ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [on, ms]);
  return now;
}

function fmtDur(ms: number): string {
  const neg = ms < 0;
  let s = Math.floor(Math.abs(ms) / 1000);
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  const body = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  return (neg ? "-" : "") + body;
}
function fmtAgo(iso: string | null): string {
  if (!iso) return "—";
  const d = Date.now() - new Date(iso).getTime();
  const m = Math.round(d / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}
function fmtDateTime(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";
}
function waLink(phone: string | null, text?: string): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d]/g, "");
  if (!digits) return null;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

function SourceBadge({ source }: { source: string }) {
  const m = SOURCE_META[source] ?? { label: source, color: "#667781", icon: "•" };
  return (
    <span style={{ background: m.color + "1a", color: m.color, padding: "2px 9px", borderRadius: 999, fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }}>
      {m.icon} {m.label}
    </span>
  );
}
function TempBadge({ score, small }: { score: number; small?: boolean }) {
  const t = tempOf(score);
  return (
    <span style={{ background: t.bg, color: t.color, padding: small ? "1px 7px" : "2px 9px", borderRadius: 999, fontSize: small ? 10.5 : 11, fontWeight: 800, whiteSpace: "nowrap" }}>
      {t.icon} {t.label}
    </span>
  );
}

// Live 15-minute SLA pill for a hot lead.
function SlaPill({ lead }: { lead: LeadItem }) {
  const sla = slaInfo(lead);
  const now = useNow(!!sla?.active);
  if (!sla) return null;
  if (!sla.active) {
    return sla.breach
      ? <span style={{ background: "#fde8e8", color: "#c81e1e", padding: "1px 8px", borderRadius: 999, fontSize: 10.5, fontWeight: 800 }}>SLA missed</span>
      : <span style={{ background: "#e9faf1", color: "#0a7d47", padding: "1px 8px", borderRadius: 999, fontSize: 10.5, fontWeight: 800 }}>✓ SLA met</span>;
  }
  const remaining = sla.dueAt - now;
  const breach = remaining < 0;
  return (
    <span style={{
      background: breach ? "#fde8e8" : "#fff4e6", color: breach ? "#c81e1e" : "#b45309",
      padding: "1px 8px", borderRadius: 999, fontSize: 10.5, fontWeight: 800, fontVariantNumeric: "tabular-nums",
    }}>
      {breach ? "⚠ Call overdue " : "⏱ Call in "}{fmtDur(remaining)}
    </span>
  );
}

export default function LeadsPage() {
  const user = useUser();
  if (!hasFeature(user, "dash_leads")) return <AccessDenied dashboard="Lead Management" />;
  return <LeadsDashboard />;
}

function LeadsDashboard() {
  const [data, setData] = useState<LeadsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [tempFilter, setTempFilter] = useState<"" | Temp["key"]>("");
  const [view, setView] = useState<"board" | "hot" | "table">("board");
  const [showNew, setShowNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const token = getToken();
    if (!token) return;
    try {
      const res = await api.leads.list(token, { search: search || undefined, source: sourceFilter || undefined });
      setData(res);
    } catch (err) {
      setError((err as ApiError).message);
    }
  }, [search, sourceFilter]);

  useEffect(() => { load(); }, [load]);

  async function move(lead: LeadItem, stage: string) {
    const token = getToken();
    if (!token || lead.stage === stage) return;
    setData((d) => d ? { ...d, leads: d.leads.map((l) => l.id === lead.id ? { ...l, stage } : l) } : d);
    try { await api.leads.move(token, lead.id, stage); await load(); } catch { await load(); }
  }

  async function patch(lead: LeadItem, body: Partial<LeadItem>) {
    const token = getToken();
    if (!token) return;
    setData((d) => d ? { ...d, leads: d.leads.map((l) => l.id === lead.id ? { ...l, ...body } : l) } : d);
    try { await api.leads.update(token, lead.id, body); await load(); } catch { await load(); }
  }

  async function remove(lead: LeadItem) {
    const token = getToken();
    if (!token) return;
    try { await api.leads.remove(token, lead.id); setOpenId(null); await load(); }
    catch (err) { alert((err as ApiError).message); }
  }

  async function sync(source: string) {
    const token = getToken();
    if (!token) return;
    setBusy(true);
    try {
      const res = await api.leads.sync(token, source);
      alert(res.message);
      await load();
    } catch (err) { alert((err as ApiError).message); } finally { setBusy(false); }
  }

  const stats = data?.stats;
  const stages = data?.stages ?? [];
  const allLeads = data?.leads ?? [];

  // Client-side temperature + search filter applied to every view.
  const filtered = useMemo(
    () => allLeads.filter((l) => !tempFilter || tempOf(l.score).key === tempFilter),
    [allLeads, tempFilter],
  );

  const byStage = useMemo(() => {
    const map: Record<string, LeadItem[]> = {};
    for (const s of stages) map[s] = [];
    filtered.forEach((l) => { (map[l.stage] ??= []).push(l); });
    return map;
  }, [filtered, stages]);

  // Hot queue: hot leads still in play, SLA-breaches first, then newest.
  const hotQueue = useMemo(() => {
    const open = allLeads.filter((l) => tempOf(l.score).key === "hot" && !["CONVERTED", "LOST"].includes(l.stage));
    return open.sort((a, b) => {
      const ba = slaInfo(a)?.breach ? 1 : 0, bb = slaInfo(b)?.breach ? 1 : 0;
      if (ba !== bb) return bb - ba;
      return new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime();
    });
  }, [allLeads]);

  // ── KPI roll-ups (today, hot now, conversion %, SLA breaches, response) ────
  const kpi = useMemo(() => {
    const todayStr = new Date().toDateString();
    const today = allLeads.filter((l) => l.created_at && new Date(l.created_at).toDateString() === todayStr).length;
    const hotNow = allLeads.filter((l) => tempOf(l.score).key === "hot" && !["CONVERTED", "LOST"].includes(l.stage)).length;
    const converted = stats?.converted ?? allLeads.filter((l) => l.stage === "CONVERTED").length;
    const total = stats?.total ?? allLeads.length;
    const conv = total ? Math.round((converted / total) * 100) : 0;
    const breaches = allLeads.reduce((n, l) => n + (slaInfo(l)?.breach ? 1 : 0), 0);
    const resp = allLeads
      .map((l) => (l.created_at && l.last_contacted_at ? new Date(l.last_contacted_at).getTime() - new Date(l.created_at).getTime() : null))
      .filter((v): v is number => v != null && v >= 0);
    const avgResp = resp.length ? Math.round(resp.reduce((a, b) => a + b, 0) / resp.length) : null;
    const wonValue = allLeads.filter((l) => l.stage === "CONVERTED").reduce((s, l) => s + (l.value ?? 0), 0);
    return { today, hotNow, converted, conv, breaches, avgResp, wonValue };
  }, [allLeads, stats]);

  // Source breakdown for the mini report strip (leads + won revenue per source).
  const bySource = useMemo(() => {
    const keys = Object.keys(SOURCE_META);
    return keys.map((k) => ({
      key: k,
      leads: allLeads.filter((l) => l.source === k).length,
      won: allLeads.filter((l) => l.source === k && l.stage === "CONVERTED").reduce((s, l) => s + (l.value ?? 0), 0),
    })).filter((r) => r.leads > 0);
  }, [allLeads]);

  const openLead = allLeads.find((l) => l.id === openId) ?? null;

  return (
    <div>
      <PageHeader title="Lead Management" subtitle="Capture → AI scoring → pipeline. Hot leads get an instant reply and a 15-minute call SLA." />

      {error && <div className="error" style={{ marginBottom: 12 }}>{error}</div>}

      <LeadsConnectBar />

      {/* KPI cards */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px,1fr))", gap: 12, marginBottom: 14 }}>
        <Stat label="Today's leads" value={kpi.today} icon="📥" bg="#eef3ff" />
        <Stat label="Hot right now" value={kpi.hotNow} icon="🔥" bg="#ffe4e6" />
        <Stat label="SLA breaches" value={kpi.breaches} icon="⏱️" bg={kpi.breaches ? "#fde8e8" : "#e9faf1"} />
        <Stat label="Avg 1st response" value={kpi.avgResp != null ? fmtDur(kpi.avgResp) : "—"} icon="⚡" bg="#fff4e6" />
        <Stat label="Conversion" value={`${kpi.conv}%`} icon="📈" bg="#e9faf1" />
        <Stat label="Pipeline value" value={stats ? inr(stats.pipeline_value) : "—"} icon="💰" bg="#fff4e6" />
        <Stat label="Won revenue" value={inr(kpi.wonValue)} icon="🏆" bg="#e9faf1" />
      </div>

      {/* Source breakdown (leads + won revenue) */}
      {bySource.length > 0 && (
        <div className="panel" style={{ padding: "12px 16px", marginBottom: 16 }}>
          <div className="muted" style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".5px", marginBottom: 8 }}>Leads &amp; revenue by source</div>
          <div style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>
            {bySource.map((r) => {
              const m = SOURCE_META[r.key];
              return (
                <div key={r.key} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 16 }}>{m.icon}</span>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>{m.label}</div>
                    <div className="muted" style={{ fontSize: 12 }}>{r.leads} lead{r.leads === 1 ? "" : "s"}{r.won > 0 ? ` · ${inr(r.won)} won` : ""}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Toolbar */}
      <div className="panel" style={{ padding: 14, marginBottom: 16, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <input placeholder="Search name, phone, email…" value={search} onChange={(e) => setSearch(e.target.value)}
          style={{ flex: 1, minWidth: 180, padding: "9px 12px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 14 }} />
        <select value={tempFilter} onChange={(e) => setTempFilter(e.target.value as "" | Temp["key"])}
          style={{ padding: "9px 12px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 14 }}>
          <option value="">All temperatures</option>
          <option value="hot">🔥 Hot</option>
          <option value="warm">🌤️ Warm</option>
          <option value="cold">❄️ Cold</option>
        </select>
        <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}
          style={{ padding: "9px 12px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 14 }}>
          <option value="">All sources</option>
          {Object.keys(SOURCE_META).map((s) => <option key={s} value={s}>{SOURCE_META[s].label}</option>)}
        </select>
        <div style={{ display: "flex", border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden" }}>
          {([["board", "Board"], ["hot", `🔥 Hot queue${hotQueue.length ? ` (${hotQueue.length})` : ""}`], ["table", "Table"]] as const).map(([v, label]) => (
            <button key={v} className="btn-mini" style={{ borderRadius: 0, background: view === v ? "var(--accent)" : undefined, color: view === v ? "#fff" : undefined, whiteSpace: "nowrap" }} onClick={() => setView(v)}>{label}</button>
          ))}
        </div>
        <button className="btn-mini" disabled={busy} onClick={() => sync("GOOGLE")}>⟳ Google</button>
        <button className="btn-mini" disabled={busy} onClick={() => sync("META")}>⟳ Meta</button>
        <button className="btn" style={{ width: "auto", padding: "9px 18px" }} onClick={() => setShowNew(true)}>+ New lead</button>
      </div>

      {/* ── Board (Kanban) ──────────────────────────────────────────────── */}
      {view === "board" && (
        <div style={{ display: "grid", gridAutoFlow: "column", gridAutoColumns: "minmax(250px, 1fr)", gap: 12, overflowX: "auto", paddingBottom: 8 }}>
          {stages.map((stage) => (
            <div key={stage}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { const id = e.dataTransfer.getData("lead"); const lead = allLeads.find((l) => l.id === id); if (lead) move(lead, stage); }}
              style={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 12, padding: 10, minHeight: 140 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, paddingBottom: 6, borderBottom: `2px solid ${STAGE_COLOR[stage] ?? "var(--border)"}` }}>
                <strong style={{ fontSize: 13 }}>{STAGE_LABEL[stage] ?? stage}</strong>
                <span className="muted" style={{ fontSize: 12 }}>{byStage[stage]?.length ?? 0}</span>
              </div>
              <div style={{ display: "grid", gap: 8 }}>
                {(byStage[stage] ?? []).map((lead) => (
                  <LeadCard key={lead.id} lead={lead} onOpen={() => setOpenId(lead.id)} />
                ))}
                {(byStage[stage]?.length ?? 0) === 0 && <div className="muted" style={{ fontSize: 12, textAlign: "center", padding: "10px 0" }}>—</div>}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── Hot queue ───────────────────────────────────────────────────── */}
      {view === "hot" && (
        <div className="panel" style={{ padding: 14 }}>
          {hotQueue.length === 0 ? (
            <p className="muted" style={{ textAlign: "center", padding: "24px 0" }}>No hot leads right now. Leads scoring 70+ appear here with a live 15-minute call SLA.</p>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {hotQueue.map((lead) => (
                <div key={lead.id} onClick={() => setOpenId(lead.id)}
                  style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", background: "var(--bg)", border: "1px solid var(--border)", borderLeft: `4px solid ${TEMPS.hot.color}`, borderRadius: 10, padding: "12px 14px", cursor: "pointer" }}>
                  <div style={{ flex: 1, minWidth: 180 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <strong style={{ fontSize: 14 }}>{lead.name}</strong>
                      <SourceBadge source={lead.source} />
                      <span className="muted" style={{ fontSize: 12 }}>Score {lead.score}</span>
                    </div>
                    <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>{lead.phone ?? lead.email ?? "—"} · {STAGE_LABEL[lead.stage] ?? lead.stage} · {fmtAgo(lead.created_at)}</div>
                  </div>
                  <SlaPill lead={lead} />
                  <div style={{ display: "flex", gap: 6 }} onClick={(e) => e.stopPropagation()}>
                    {lead.phone && <a className="btn-mini" href={`tel:${lead.phone}`}>📞 Call</a>}
                    {waLink(lead.phone) && <a className="btn-mini" href={waLink(lead.phone)!} target="_blank" rel="noreferrer">💬 WhatsApp</a>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Table ───────────────────────────────────────────────────────── */}
      {view === "table" && (
        <div className="panel" style={{ padding: 0, overflow: "hidden" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead>
              <tr style={{ background: "var(--bg)", textAlign: "left" }}>
                {["Name", "Temp", "Source", "Stage", "Score", "Value", "Age"].map((h) => <th key={h} style={{ padding: "10px 14px", fontSize: 12, color: "var(--muted)" }}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {filtered.map((lead) => (
                <tr key={lead.id} onClick={() => setOpenId(lead.id)} style={{ borderTop: "1px solid var(--border)", cursor: "pointer" }}>
                  <td style={{ padding: "10px 14px" }}><strong>{lead.name}</strong>{lead.company && <div className="muted" style={{ fontSize: 12 }}>{lead.company}</div>}</td>
                  <td style={{ padding: "10px 14px" }}><TempBadge score={lead.score} small /></td>
                  <td style={{ padding: "10px 14px" }}><SourceBadge source={lead.source} /></td>
                  <td style={{ padding: "10px 14px" }} onClick={(e) => e.stopPropagation()}>
                    <select value={lead.stage} onChange={(e) => move(lead, e.target.value)} style={{ padding: "5px 8px", border: "1px solid var(--border)", borderRadius: 8, fontSize: 13 }}>
                      {stages.map((s) => <option key={s} value={s}>{STAGE_LABEL[s] ?? s}</option>)}
                    </select>
                  </td>
                  <td style={{ padding: "10px 14px" }}>{lead.score}</td>
                  <td style={{ padding: "10px 14px" }}>{lead.value ? inr(lead.value) : "—"}</td>
                  <td style={{ padding: "10px 14px" }} className="muted">{fmtAgo(lead.created_at)}</td>
                </tr>
              ))}
              {filtered.length === 0 && <tr><td colSpan={7} style={{ padding: 24, textAlign: "center" }} className="muted">No leads match. Add one or sync a source.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {openLead && (
        <LeadDrawer
          lead={openLead}
          stages={stages}
          onClose={() => setOpenId(null)}
          onMove={(s) => move(openLead, s)}
          onPatch={(b) => patch(openLead, b)}
          onDelete={() => { if (confirm("Delete this lead?")) remove(openLead); }}
        />
      )}

      {showNew && <NewLeadModal sources={data?.sources ?? Object.keys(SOURCE_META)} onClose={() => setShowNew(false)} onCreated={() => { setShowNew(false); load(); }} />}
    </div>
  );
}

function LeadCard({ lead, onOpen }: { lead: LeadItem; onOpen: () => void }) {
  const t = tempOf(lead.score);
  return (
    <div draggable onDragStart={(e) => e.dataTransfer.setData("lead", lead.id)} onClick={onOpen}
      style={{ background: "var(--bg)", border: "1px solid var(--border)", borderLeft: `4px solid ${t.color}`, borderRadius: 10, padding: "10px 12px", cursor: "pointer" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
        <strong style={{ fontSize: 13.5 }}>{lead.name}</strong>
        <SourceBadge source={lead.source} />
      </div>
      {lead.company && <div className="muted" style={{ fontSize: 12 }}>{lead.company}</div>}
      <div className="muted" style={{ fontSize: 12 }}>{lead.phone ?? lead.email ?? ""}</div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginTop: 7, flexWrap: "wrap" }}>
        <TempBadge score={lead.score} small />
        <SlaPill lead={lead} />
        {lead.value ? <span style={{ fontSize: 12, fontWeight: 700 }}>{inr(lead.value)}</span> : null}
      </div>
    </div>
  );
}

// ── Lead detail drawer: info, timeline, quick actions, quick reply ──────────
function LeadDrawer({ lead, stages, onClose, onMove, onPatch, onDelete }: {
  lead: LeadItem; stages: string[];
  onClose: () => void; onMove: (stage: string) => void; onPatch: (body: Partial<LeadItem>) => void; onDelete: () => void;
}) {
  const t = tempOf(lead.score);
  const [reply, setReply] = useState("");
  const [edit, setEdit] = useState(false);
  const [form, setForm] = useState({ name: lead.name, phone: lead.phone ?? "", email: lead.email ?? "", company: lead.company ?? "", value: lead.value?.toString() ?? "", notes: lead.notes ?? "" });
  useEffect(() => { setForm({ name: lead.name, phone: lead.phone ?? "", email: lead.email ?? "", company: lead.company ?? "", value: lead.value?.toString() ?? "", notes: lead.notes ?? "" }); setEdit(false); setReply(""); }, [lead.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Moving to a contacting stage is what stamps last_contacted_at on the server
  // (the update endpoint ignores that field), so log first contact via a move.
  function markContacted() {
    if (lead.last_contacted_at) return;
    onMove("CONTACTED");
  }
  function noShow() {
    if (!confirm("Mark this lead as a no-show and move it to Lost?")) return;
    const note = `${lead.notes ? lead.notes + "\n" : ""}[No-show] ${new Date().toLocaleString("en-IN")}`;
    onPatch({ stage: "LOST", notes: note } as Partial<LeadItem>);
  }
  function saveEdit() {
    onPatch({ name: form.name, phone: form.phone || null, email: form.email || null, company: form.company || null, value: form.value ? Number(form.value) : null, notes: form.notes || null } as Partial<LeadItem>);
    setEdit(false);
  }

  const sla = slaInfo(lead);
  // Activity timeline derived from the lead's own fields.
  const timeline: { icon: string; title: string; when: string | null }[] = [
    { icon: "✨", title: `Lead captured from ${SOURCE_META[lead.source]?.label ?? lead.source} · AI score ${lead.score} (${t.label})`, when: lead.created_at },
    ...(lead.last_contacted_at ? [{ icon: "📞", title: "First contact logged", when: lead.last_contacted_at }] : []),
    { icon: "📍", title: `Currently in ${STAGE_LABEL[lead.stage] ?? lead.stage}`, when: null },
    ...(lead.agent ? [{ icon: "👤", title: `Assigned to ${lead.agent.name}`, when: null }] : []),
  ];

  const wa = waLink(lead.phone, reply || undefined);

  return (
    <div className="msg-info-overlay" onClick={onClose} style={{ zIndex: 220, alignItems: "stretch", justifyContent: "flex-end" }}>
      <div onClick={(e) => e.stopPropagation()}
        style={{ background: "var(--card, #fff)", width: "min(440px, 96vw)", height: "100%", overflowY: "auto", boxShadow: "-20px 0 60px rgba(10,15,40,.25)", padding: 18, display: "flex", flexDirection: "column", gap: 14 }}>
        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
          <div>
            <h2 style={{ margin: "0 0 6px", fontSize: 20 }}>{lead.name}</h2>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <TempBadge score={lead.score} />
              <SourceBadge source={lead.source} />
              <span className="muted" style={{ fontSize: 12.5 }}>Score {lead.score}</span>
            </div>
          </div>
          <button className="btn-mini" onClick={onClose}>✕</button>
        </div>

        {sla && (
          <div style={{ background: sla.active ? (sla.breach ? "#fde8e8" : "#fff4e6") : (sla.breach ? "#fde8e8" : "#e9faf1"), borderRadius: 10, padding: "9px 12px", fontSize: 13, fontWeight: 600, color: sla.breach ? "#c81e1e" : sla.active ? "#b45309" : "#0a7d47" }}>
            15-min call SLA: <SlaPill lead={lead} />
          </div>
        )}

        {/* Quick actions */}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {lead.phone && <a className="btn-mini" href={`tel:${lead.phone}`}>📞 Call</a>}
          {waLink(lead.phone) && <a className="btn-mini" href={waLink(lead.phone)!} target="_blank" rel="noreferrer">💬 WhatsApp</a>}
          <button className="btn-mini" onClick={markContacted} disabled={!!lead.last_contacted_at} style={lead.last_contacted_at ? { opacity: 0.55 } : undefined}>{lead.last_contacted_at ? "✓ Contacted" : "✓ Mark contacted"}</button>
          <button className="btn-mini" onClick={noShow}>🚫 No-show</button>
          <button className="btn-mini" onClick={() => setEdit((v) => !v)}>{edit ? "Cancel" : "✏️ Edit"}</button>
        </div>

        {/* Pipeline stage */}
        <div>
          <div className="muted" style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".5px", marginBottom: 6 }}>Pipeline stage</div>
          <select value={lead.stage} onChange={(e) => onMove(e.target.value)} style={{ width: "100%", padding: "9px 12px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 14 }}>
            {stages.map((s) => <option key={s} value={s}>{STAGE_LABEL[s] ?? s}</option>)}
          </select>
        </div>

        {edit ? (
          <div style={{ display: "grid", gap: 10 }}>
            <div className="field"><label>Name</label><input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></div>
            <div className="field"><label>Phone</label><input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} /></div>
            <div className="field"><label>Email</label><input value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} /></div>
            <div className="field"><label>Company</label><input value={form.company} onChange={(e) => setForm((f) => ({ ...f, company: e.target.value }))} /></div>
            <div className="field"><label>Estimated value (₹)</label><input type="number" value={form.value} onChange={(e) => setForm((f) => ({ ...f, value: e.target.value }))} /></div>
            <div className="field"><label>Notes</label><textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={3} style={{ width: "100%", padding: "10px 12px", border: "1px solid var(--border)", borderRadius: 10, fontFamily: "inherit", resize: "vertical" }} /></div>
            <button className="btn" style={{ width: "auto", padding: "9px 20px" }} onClick={saveEdit}>Save changes</button>
          </div>
        ) : (
          <>
            {/* Contact + value */}
            <div style={{ display: "grid", gap: 4, fontSize: 13.5 }}>
              <Row label="Phone" value={lead.phone ?? "—"} />
              <Row label="Email" value={lead.email ?? "—"} />
              <Row label="Company" value={lead.company ?? "—"} />
              <Row label="Value" value={lead.value ? inr(lead.value) : "—"} />
              <Row label="Captured" value={fmtDateTime(lead.created_at)} />
              <Row label="Last contact" value={lead.last_contacted_at ? fmtDateTime(lead.last_contacted_at) : "Not yet"} />
            </div>

            {lead.notes && (
              <div>
                <div className="muted" style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".5px", marginBottom: 6 }}>Notes</div>
                <div style={{ fontSize: 13.5, whiteSpace: "pre-wrap", background: "var(--bg)", borderRadius: 10, padding: "10px 12px" }}>{lead.notes}</div>
              </div>
            )}

            {/* Timeline */}
            <div>
              <div className="muted" style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".5px", marginBottom: 8 }}>Activity timeline</div>
              <div style={{ display: "grid", gap: 10 }}>
                {timeline.map((e, i) => (
                  <div key={i} style={{ display: "flex", gap: 10 }}>
                    <span style={{ fontSize: 15 }}>{e.icon}</span>
                    <div>
                      <div style={{ fontSize: 13.5 }}>{e.title}</div>
                      {e.when && <div className="muted" style={{ fontSize: 12 }}>{fmtDateTime(e.when)} · {fmtAgo(e.when)}</div>}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Quick reply (opens WhatsApp with the drafted text) */}
            {lead.phone && (
              <div>
                <div className="muted" style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".5px", marginBottom: 6 }}>Quick reply</div>
                <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={3} placeholder="Type a message…"
                  style={{ width: "100%", padding: "10px 12px", border: "1px solid var(--border)", borderRadius: 10, fontFamily: "inherit", resize: "vertical", fontSize: 14 }} />
                <a className="btn" href={wa ?? "#"} target="_blank" rel="noreferrer"
                  onClick={(e) => { if (!wa) e.preventDefault(); else markContacted(); }}
                  style={{ display: "inline-block", width: "auto", padding: "9px 20px", marginTop: 8, opacity: wa ? 1 : 0.5, pointerEvents: wa ? "auto" : "none" }}>
                  💬 Send on WhatsApp
                </a>
              </div>
            )}
          </>
        )}

        <div style={{ marginTop: "auto", paddingTop: 10, borderTop: "1px solid var(--border)" }}>
          <button className="btn-mini" style={{ color: "var(--danger, #c81e1e)" }} onClick={onDelete}>🗑 Delete lead</button>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "3px 0" }}>
      <span className="muted">{label}</span>
      <span style={{ fontWeight: 600, textAlign: "right" }}>{value}</span>
    </div>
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

function LeadsConnectBar() {
  const [meta, setMeta] = useState<LeadConnection | null>(null);
  const [google, setGoogle] = useState<GoogleLeadConnection | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [showGoogle, setShowGoogle] = useState(false);

  const load = useCallback(() => {
    const token = getToken();
    if (!token) return;
    api.leads.metaConnection(token).then(setMeta).catch(() => {});
  }, []);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("meta_connect");
    if (p) {
      setMsg(p === "success" ? "Meta connected. New lead-ad submissions will import automatically; use “Sync Meta” to backfill." : `Meta connection ${p.replace(/_/g, " ")}.`);
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  async function connectMeta() {
    const token = getToken();
    if (!token) return;
    setBusy(true);
    try { const r = await api.leads.metaConnect(token); window.location.href = r.url; }
    catch (e) { setMsg((e as ApiError).message); setBusy(false); }
  }
  async function disconnectMeta() {
    const token = getToken();
    if (!token || !confirm("Disconnect Meta Lead Ads?")) return;
    setBusy(true);
    try { await api.leads.metaDisconnect(token); load(); } catch (e) { setMsg((e as ApiError).message); } finally { setBusy(false); }
  }
  async function openGoogle() {
    const token = getToken();
    if (!token) return;
    setBusy(true);
    try { setGoogle(await api.leads.googleConnection(token)); setShowGoogle(true); }
    catch (e) { setMsg((e as ApiError).message); } finally { setBusy(false); }
  }

  return (
    <div className="panel" style={{ padding: "12px 16px", marginBottom: 16, display: "grid", gap: 10 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <span style={{ fontSize: 20 }}>{meta?.connected ? "🟢" : "📘"}</span>
        <div style={{ flex: 1, minWidth: 200 }}>
          <strong style={{ fontSize: 14 }}>Meta Lead Ads</strong>
          <div className="muted" style={{ fontSize: 12.5 }}>
            {meta && !meta.configured ? "Not configured on the server (set META_APP_ID / META_APP_SECRET)."
              : meta?.connected ? `Connected${meta.page ? ` · ${meta.page}` : ""}. Leads import in real time via webhook.`
              : "Connect a Facebook Page to auto-import Lead Ad submissions."}
          </div>
        </div>
        {meta?.configured && (meta.connected
          ? <button className="btn-mini" disabled={busy} onClick={disconnectMeta}>Disconnect</button>
          : <button className="btn-mini" disabled={busy} onClick={connectMeta}>{busy ? "Redirecting…" : "Connect Meta"}</button>)}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 10 }}>
        <span style={{ fontSize: 20 }}>🔎</span>
        <div style={{ flex: 1, minWidth: 200 }}>
          <strong style={{ fontSize: 14 }}>Google Lead Forms</strong>
          <div className="muted" style={{ fontSize: 12.5 }}>Paste a webhook URL + key into your Google Ads lead-form extension to receive leads.</div>
        </div>
        <button className="btn-mini" disabled={busy} onClick={openGoogle}>Webhook details</button>
      </div>

      {msg && <div className="muted" style={{ fontSize: 12.5, color: "var(--green)" }}>{msg}</div>}

      {showGoogle && google && (
        <div className="msg-info-overlay" onClick={() => setShowGoogle(false)} style={{ zIndex: 200 }}>
          <div className="msg-info-panel" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 style={{ margin: 0 }}>Google Lead Form webhook</h2>
              <button className="btn-mini" onClick={() => setShowGoogle(false)}>Close</button>
            </div>
            <p className="muted" style={{ fontSize: 13 }}>In Google Ads → your lead-form extension → “Webhook integration”, paste these two values. Leads then arrive here automatically.</p>
            <label style={{ fontSize: 12, fontWeight: 700 }}>Webhook URL</label>
            <input readOnly value={google.webhook_url} onFocus={(e) => e.target.select()}
              style={{ width: "100%", padding: "9px 12px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 13, marginBottom: 10 }} />
            <label style={{ fontSize: 12, fontWeight: 700 }}>Key</label>
            <input readOnly value={google.google_key} onFocus={(e) => e.target.select()}
              style={{ width: "100%", padding: "9px 12px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 13 }} />
          </div>
        </div>
      )}
    </div>
  );
}

function NewLeadModal({ sources, onClose, onCreated }: { sources: string[]; onClose: () => void; onCreated: () => void }) {
  const [form, setForm] = useState({ name: "", phone: "", email: "", company: "", source: "MANUAL", score: "", value: "", notes: "" });
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const token = getToken();
    if (!token) return;
    setSaving(true); setErr(null);
    try {
      await api.leads.create(token, {
        name: form.name, phone: form.phone || null, email: form.email || null, company: form.company || null,
        source: form.source, score: form.score ? Number(form.score) : undefined,
        value: form.value ? Number(form.value) : null, notes: form.notes || null,
      } as never);
      onCreated();
    } catch (e2) {
      const ae = e2 as ApiError;
      setErr(ae.errors ? Object.values(ae.errors).flat().join(". ") : ae.message);
    } finally { setSaving(false); }
  }

  const previewTemp = form.score ? tempOf(Number(form.score)) : null;

  return (
    <div className="msg-info-overlay" onClick={onClose} style={{ zIndex: 200 }}>
      <div className="msg-info-panel" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ margin: 0 }}>New lead</h2>
          <button className="btn-mini" onClick={onClose}>Close</button>
        </div>
        {err && <div className="error" style={{ marginTop: 10 }}>{err}</div>}
        <form onSubmit={submit} style={{ marginTop: 10 }}>
          <div className="field"><label>Name</label><input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required placeholder="Lead name" /></div>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <div className="field" style={{ flex: 1, minWidth: 180 }}><label>Phone</label><input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} placeholder="+91…" /></div>
            <div className="field" style={{ flex: 1, minWidth: 180 }}><label>Email</label><input type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} placeholder="name@email.com" /></div>
          </div>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <div className="field" style={{ flex: 1, minWidth: 180 }}><label>Company</label><input value={form.company} onChange={(e) => setForm((f) => ({ ...f, company: e.target.value }))} /></div>
            <div className="field" style={{ flex: 1, minWidth: 140 }}><label>Source</label>
              <select value={form.source} onChange={(e) => setForm((f) => ({ ...f, source: e.target.value }))} style={{ width: "100%", padding: "10px 12px", border: "1px solid var(--border)", borderRadius: 10 }}>
                {sources.map((s) => <option key={s} value={s}>{SOURCE_META[s]?.label ?? s}</option>)}
              </select>
            </div>
          </div>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <div className="field" style={{ flex: 1, minWidth: 140 }}>
              <label>Score (0–100) {previewTemp && <span style={{ color: previewTemp.color, fontWeight: 800 }}>{previewTemp.icon} {previewTemp.label}</span>}</label>
              <input type="number" min={0} max={100} value={form.score} onChange={(e) => setForm((f) => ({ ...f, score: e.target.value }))} placeholder="0" />
            </div>
            <div className="field" style={{ flex: 1, minWidth: 140 }}><label>Estimated value (₹)</label><input type="number" value={form.value} onChange={(e) => setForm((f) => ({ ...f, value: e.target.value }))} placeholder="0" /></div>
          </div>
          <div className="field"><label>Notes</label><textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={2} style={{ width: "100%", padding: "10px 12px", border: "1px solid var(--border)", borderRadius: 10, fontFamily: "inherit", resize: "vertical" }} /></div>
          <button className="btn" disabled={saving} style={{ width: "auto", padding: "11px 24px" }}>{saving ? "Saving…" : "Create lead"}</button>
        </form>
      </div>
    </div>
  );
}
