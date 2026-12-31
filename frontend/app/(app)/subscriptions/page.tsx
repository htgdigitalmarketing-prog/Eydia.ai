"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  api, ApiError, AdminSubscriptionRow, SubscriptionOverview,
  SubscriptionHistoryPayment, SubscriptionAuditEntry, SubscriptionNotifSettings, PaginationMeta,
} from "@/lib/api";
import { getToken, startImpersonation } from "@/lib/auth";
import { useUser } from "@/lib/user-context";
import { PageHeader } from "@/components/PageHeader";
import { LoadingBlock } from "@/components/Preloader";
import { statusMeta } from "@/lib/subscriptionStatus";

type CardKey = "total" | "active" | "expiring_soon" | "expired" | "inactive" | "renewed";

const CARDS: { key: CardKey; label: string; icon: string; bg: string }[] = [
  { key: "total", label: "Total Clients", icon: "🏢", bg: "#e7f0ff" },
  { key: "active", label: "Active Plans", icon: "✅", bg: "#e7f7ef" },
  { key: "expiring_soon", label: "Expiring Soon", icon: "⏳", bg: "#fff3e0" },
  { key: "expired", label: "Expired", icon: "⛔", bg: "#fdecec" },
  { key: "inactive", label: "Inactive", icon: "🚫", bg: "#eef1f2" },
  { key: "renewed", label: "Renewed", icon: "🔄", bg: "#e7f0ff" },
];

function Chip({ status }: { status: string }) {
  const m = statusMeta(status);
  return <span style={{ background: m.bg, color: m.fg, padding: "2px 10px", borderRadius: 999, fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }}>{m.label}</span>;
}

export default function SubscriptionsPage() {
  const me = useUser();
  const [overview, setOverview] = useState<SubscriptionOverview | null>(null);
  const [rows, setRows] = useState<AdminSubscriptionRow[]>([]);
  const [meta, setMeta] = useState<PaginationMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [filter, setFilter] = useState<CardKey>("total");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("expiry_date");
  const [dir, setDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);

  const [history, setHistory] = useState<{ row: AdminSubscriptionRow; payments: SubscriptionHistoryPayment[]; audit: SubscriptionAuditEntry[] } | null>(null);
  const [extendFor, setExtendFor] = useState<AdminSubscriptionRow | null>(null);
  const [extendDays, setExtendDays] = useState(30);
  const [busy, setBusy] = useState<string | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<SubscriptionNotifSettings | null>(null);

  const loadOverview = useCallback(() => {
    const t = getToken();
    if (!t) return;
    api.admin.subscriptionOverview(t).then((r) => setOverview(r.overview)).catch(() => {});
  }, []);

  const loadRows = useCallback(() => {
    const t = getToken();
    if (!t) return;
    setLoading(true);
    api.admin.subscriptions(t, { filter, search, sort, dir, page, per_page: 25 })
      .then((r) => { setRows(r.subscriptions); setMeta(r.meta); })
      .catch((e) => setError((e as ApiError).message))
      .finally(() => setLoading(false));
  }, [filter, search, sort, dir, page]);

  useEffect(() => { loadOverview(); }, [loadOverview]);
  useEffect(() => { const id = setTimeout(loadRows, search ? 300 : 0); return () => clearTimeout(id); }, [loadRows, search]);
  useEffect(() => { setPage(1); }, [filter, search]);

  function flash(msg: string) { setNotice(msg); setTimeout(() => setNotice(null), 3500); }

  function toggleSort(col: string) {
    if (sort === col) setDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSort(col); setDir("asc"); }
  }

  async function act(row: AdminSubscriptionRow, kind: "remind" | "renew" | "toggle") {
    const t = getToken();
    if (!t) return;
    setBusy(row.tenant_id + kind);
    try {
      if (kind === "remind") { await api.admin.remindSubscription(t, row.tenant_id); flash("Reminder sent to " + (row.company ?? "client") + "."); }
      else if (kind === "renew") { await api.admin.renewSubscription(t, row.tenant_id); flash("Subscription renewed."); }
      else { await api.admin.toggleCompany(t, row.tenant_id); flash(row.account_active ? "Client deactivated." : "Client activated."); }
      loadRows(); loadOverview();
    } catch (e) { setError((e as ApiError).message); }
    finally { setBusy(null); }
  }

  async function submitExtend(e: React.FormEvent) {
    e.preventDefault();
    const t = getToken();
    if (!t || !extendFor) return;
    setBusy("extend");
    try {
      await api.admin.extendSubscription(t, extendFor.tenant_id, extendDays);
      flash("Validity extended by " + extendDays + " days.");
      setExtendFor(null); loadRows(); loadOverview();
    } catch (e2) { setError((e2 as ApiError).message); }
    finally { setBusy(null); }
  }

  function openHistory(row: AdminSubscriptionRow) {
    const t = getToken();
    if (!t) return;
    setHistory({ row, payments: [], audit: [] });
    api.admin.subscriptionHistory(t, row.tenant_id)
      .then((r) => setHistory({ row, payments: r.payments, audit: r.audit }))
      .catch((e) => setError((e as ApiError).message));
  }

  function openSettings() {
    const t = getToken();
    if (!t) return;
    setSettingsOpen(true);
    if (!settings) api.admin.subscriptionSettings(t).then((r) => setSettings(r.settings)).catch(() => {});
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    const t = getToken();
    if (!t || !settings) return;
    setBusy("settings");
    try {
      const r = await api.admin.updateSubscriptionSettings(t, settings);
      setSettings(r.settings); flash("Notification settings saved.");
      setSettingsOpen(false);
    } catch (e2) { setError((e2 as ApiError).message); }
    finally { setBusy(null); }
  }

  function viewClient(row: AdminSubscriptionRow) {
    const t = getToken();
    if (!t) return;
    api.admin.impersonate(t, row.tenant_id).then((res) => {
      startImpersonation(t, res.token);
      window.location.href = "/dashboard";
    }).catch((e) => setError((e as ApiError).message));
  }

  if (!me.is_super_admin) return <div className="panel">This page is for the platform admin only.</div>;

  return (
    <div>
      <PageHeader title="Subscriptions" subtitle="Expiry, renewals & reminders across all clients" />

      {error && <div className="error" style={{ marginBottom: 12 }}>{error}</div>}
      {notice && <div className="msg-info-panel" style={{ marginBottom: 12, background: "#e7f7ef", color: "#1a7f52", border: "1px solid #bfe8d2" }}>{notice}</div>}

      {/* Summary cards (click to filter the table). */}
      <div className="stat-cards" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 12 }}>
        {CARDS.map((c) => {
          const val = c.key === "total" ? overview?.total_clients : overview?.[c.key as keyof SubscriptionOverview];
          const on = filter === c.key;
          return (
            <button
              key={c.key}
              className="stat-card"
              onClick={() => setFilter(c.key)}
              style={{ cursor: "pointer", textAlign: "left", border: on ? "2px solid var(--accent, #1877f2)" : "1px solid #eef1f2", background: "var(--panel-bg,#fff)" }}
            >
              <div className="ic" style={{ background: c.bg }}>{c.icon}</div>
              <div>
                <div className="sc-label">{c.label}</div>
                <div className="sc-value">{val ?? "—"}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Toolbar */}
      <div className="panel" style={{ marginTop: 16, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
        <input className="field" placeholder="Search company or phone…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ flex: "1 1 220px", maxWidth: 320 }} />
        <span className="muted" style={{ fontSize: 12 }}>Filter: <b>{CARDS.find((c) => c.key === filter)?.label}</b></span>
        <div style={{ flex: 1 }} />
        <a className="btn-mini" href={api.admin.subscriptionExportUrl(filter === "total" ? undefined : filter)} target="_blank" rel="noreferrer">⬇ Export CSV</a>
        <button className="btn-mini" onClick={openSettings}>⚙ Reminder settings</button>
      </div>

      {/* Table */}
      <div className="panel" style={{ marginTop: 12, overflowX: "auto", padding: 0 }}>
        {loading ? <LoadingBlock /> : rows.length === 0 ? (
          <div className="muted" style={{ padding: 24, textAlign: "center" }}>No subscriptions match this filter.</div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 980 }}>
            <thead>
              <tr style={{ textAlign: "left", fontSize: 12, color: "#667781", background: "#f8fafb", borderBottom: "1px solid #eef1f2" }}>
                <Th label="Company" col="company" sort={sort} dir={dir} onSort={toggleSort} />
                <th style={{ padding: "12px 14px" }}>Contact</th>
                <Th label="Plan" col="plan_name" sort={sort} dir={dir} onSort={toggleSort} />
                <th style={{ padding: "12px 14px" }}>Cycle</th>
                <Th label="Start" col="start_date" sort={sort} dir={dir} onSort={toggleSort} />
                <Th label="Expiry" col="expiry_date" sort={sort} dir={dir} onSort={toggleSort} />
                <Th label="Left" col="remaining_days" sort={sort} dir={dir} onSort={toggleSort} />
                <Th label="Renewal" col="renewal_amount" sort={sort} dir={dir} onSort={toggleSort} />
                <th style={{ padding: "12px 14px" }}>Payment</th>
                <Th label="Status" col="status" sort={sort} dir={dir} onSort={toggleSort} />
                <th style={{ padding: "12px 14px", textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.tenant_id} style={{ borderBottom: "1px solid #f4f6f7", fontSize: 13 }}>
                  <td style={{ padding: "10px 14px", fontWeight: 600 }}>{r.company ?? "—"}</td>
                  <td style={{ padding: "10px 14px" }} className="muted">{r.contact ?? "—"}</td>
                  <td style={{ padding: "10px 14px" }}>{r.plan_name}</td>
                  <td style={{ padding: "10px 14px" }}>{r.billing_cycle}</td>
                  <td style={{ padding: "10px 14px" }} className="muted">{r.start_date ?? "—"}</td>
                  <td style={{ padding: "10px 14px" }}>{r.expiry_date ?? "—"}</td>
                  <td style={{ padding: "10px 14px", fontWeight: 600, color: r.remaining_days != null && r.remaining_days < 0 ? "#c0392b" : r.remaining_days != null && r.remaining_days <= 7 ? "#b26a00" : "inherit" }}>
                    {r.remaining_days == null ? "—" : r.remaining_days < 0 ? "Expired" : r.remaining_days + "d"}
                  </td>
                  <td style={{ padding: "10px 14px" }}>{r.renewal_amount_display}</td>
                  <td style={{ padding: "10px 14px" }} className="muted">{r.payment_status}</td>
                  <td style={{ padding: "10px 14px" }}><Chip status={r.status} /></td>
                  <td style={{ padding: "10px 14px", textAlign: "right", whiteSpace: "nowrap" }}>
                    <div style={{ display: "inline-flex", gap: 4, flexWrap: "wrap", justifyContent: "flex-end" }}>
                      <button className="btn-mini" disabled={busy === r.tenant_id + "remind" || !r.subscription_id} onClick={() => act(r, "remind")}>Remind</button>
                      <button className="btn-mini" disabled={!r.subscription_id} onClick={() => { setExtendFor(r); setExtendDays(30); }}>Extend</button>
                      <button className="btn-mini" disabled={busy === r.tenant_id + "renew" || !r.subscription_id} onClick={() => act(r, "renew")}>Renew</button>
                      <button className="btn-mini" disabled={busy === r.tenant_id + "toggle"} onClick={() => act(r, "toggle")}>{r.account_active ? "Deactivate" : "Activate"}</button>
                      <button className="btn-mini" onClick={() => openHistory(r)}>History</button>
                      <button className="btn-mini" onClick={() => viewClient(r)}>View</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {meta && meta.last_page > 1 && (
        <div style={{ display: "flex", gap: 8, justifyContent: "center", marginTop: 12, alignItems: "center" }}>
          <button className="btn-mini" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>‹ Prev</button>
          <span className="muted" style={{ fontSize: 13 }}>Page {meta.current_page} / {meta.last_page}</span>
          <button className="btn-mini" disabled={page >= meta.last_page} onClick={() => setPage((p) => p + 1)}>Next ›</button>
        </div>
      )}

      {/* Extend modal */}
      {extendFor && (
        <div className="msg-info-overlay" onClick={() => setExtendFor(null)}>
          <form className="msg-info-panel" onClick={(e) => e.stopPropagation()} onSubmit={submitExtend} style={{ maxWidth: 380 }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Extend validity</div>
            <div className="muted" style={{ fontSize: 13, marginBottom: 10 }}>{extendFor.company} — current expiry {extendFor.expiry_date ?? "—"}.</div>
            <label className="muted" style={{ fontSize: 12 }}>Add days</label>
            <input className="field" type="number" min={1} max={3650} value={extendDays} onChange={(e) => setExtendDays(Math.max(1, Number(e.target.value) || 1))} />
            <div style={{ display: "flex", gap: 8, marginTop: 14, justifyContent: "flex-end" }}>
              <button type="button" className="btn-mini" onClick={() => setExtendFor(null)}>Cancel</button>
              <button type="submit" className="btn" disabled={busy === "extend"}>Extend</button>
            </div>
          </form>
        </div>
      )}

      {/* History modal */}
      {history && (
        <div className="msg-info-overlay" onClick={() => setHistory(null)}>
          <div className="msg-info-panel" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560, maxHeight: "80vh", overflowY: "auto" }}>
            <div style={{ fontWeight: 700, marginBottom: 2 }}>{history.row.company} — history</div>
            <div className="muted" style={{ fontSize: 12, marginBottom: 12 }}>Plan {history.row.plan_name} · {history.row.billing_cycle}</div>

            <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>Payments</div>
            {history.payments.length === 0 ? <div className="muted" style={{ fontSize: 13 }}>No payments recorded.</div> : (
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, marginBottom: 14 }}>
                <tbody>
                  {history.payments.map((p, i) => (
                    <tr key={i} style={{ borderBottom: "1px solid #f4f6f7" }}>
                      <td style={{ padding: "6px 4px" }}>{p.number ?? "—"}</td>
                      <td style={{ padding: "6px 4px" }}>{p.plan ?? "—"}{p.months ? ` (${p.months}mo)` : ""}</td>
                      <td style={{ padding: "6px 4px" }}>{p.total}</td>
                      <td style={{ padding: "6px 4px" }}>{p.status}</td>
                      <td style={{ padding: "6px 4px" }} className="muted">{p.issued_at ? new Date(p.issued_at).toLocaleDateString("en-IN") : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>Activity log</div>
            {history.audit.length === 0 ? <div className="muted" style={{ fontSize: 13 }}>No activity yet.</div> : (
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {history.audit.map((a, i) => (
                  <div key={i} style={{ fontSize: 12, display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <span><b>{a.action}</b> {a.details ? Object.entries(a.details).map(([k, v]) => `${k}=${v}`).join(", ") : ""}</span>
                    <span className="muted">{a.at ? new Date(a.at).toLocaleString("en-IN") : ""}</span>
                  </div>
                ))}
              </div>
            )}
            <div style={{ textAlign: "right", marginTop: 14 }}><button className="btn-mini" onClick={() => setHistory(null)}>Close</button></div>
          </div>
        </div>
      )}

      {/* Reminder settings modal */}
      {settingsOpen && (
        <div className="msg-info-overlay" onClick={() => setSettingsOpen(false)}>
          <form className="msg-info-panel" onClick={(e) => e.stopPropagation()} onSubmit={saveSettings} style={{ maxWidth: 440 }}>
            <div style={{ fontWeight: 700, marginBottom: 10 }}>Reminder & notification settings</div>
            {!settings ? <LoadingBlock /> : (
              <>
                <label className="muted" style={{ fontSize: 12 }}>Reminder days before expiry (comma-separated)</label>
                <input
                  className="field"
                  value={settings.reminder_days.join(", ")}
                  onChange={(e) => setSettings({ ...settings, reminder_days: e.target.value.split(",").map((x) => parseInt(x.trim(), 10)).filter((n) => n > 0 && n <= 90) })}
                  placeholder="15, 7, 3, 1"
                />
                <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12, fontSize: 13 }}>
                  <input type="checkbox" checked={settings.whatsapp_enabled} onChange={(e) => setSettings({ ...settings, whatsapp_enabled: e.target.checked })} />
                  Also send reminders over WhatsApp (best-effort)
                </label>
                {settings.whatsapp_enabled && (
                  <div style={{ marginTop: 10, display: "grid", gap: 8 }}>
                    <input className="field" placeholder="WhatsApp number UUID (platform)" value={settings.whatsapp_phone_uuid ?? ""} onChange={(e) => setSettings({ ...settings, whatsapp_phone_uuid: e.target.value })} />
                    <input className="field" placeholder="Approved template name" value={settings.whatsapp_template ?? ""} onChange={(e) => setSettings({ ...settings, whatsapp_template: e.target.value })} />
                    <input className="field" placeholder="Template language (e.g. en)" value={settings.whatsapp_language ?? "en"} onChange={(e) => setSettings({ ...settings, whatsapp_language: e.target.value })} />
                    <div className="muted" style={{ fontSize: 11 }}>Template must have 3 body params: plan, expiry date, remaining days. If left unconfigured, WhatsApp is skipped silently and in-app notifications still work.</div>
                  </div>
                )}
                <div style={{ display: "flex", gap: 8, marginTop: 16, justifyContent: "flex-end" }}>
                  <button type="button" className="btn-mini" onClick={() => setSettingsOpen(false)}>Cancel</button>
                  <button type="submit" className="btn" disabled={busy === "settings"}>Save</button>
                </div>
              </>
            )}
          </form>
        </div>
      )}
    </div>
  );
}

function Th({ label, col, sort, dir, onSort }: { label: string; col: string; sort: string; dir: string; onSort: (c: string) => void }) {
  const on = sort === col;
  return (
    <th style={{ padding: "12px 14px", cursor: "pointer", userSelect: "none" }} onClick={() => onSort(col)}>
      {label}{on ? (dir === "asc" ? " ▲" : " ▼") : ""}
    </th>
  );
}
