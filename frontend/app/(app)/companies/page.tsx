"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { api, ApiError, Company, CompanyUser } from "@/lib/api";
import { getToken, startImpersonation } from "@/lib/auth";
import { useUser } from "@/lib/user-context";
import { PageHeader } from "@/components/PageHeader";
import { LoadingBlock } from "@/components/Preloader";

const EMPTY = { company_name: "", owner_name: "", owner_email: "", password: "", phone: "", plan_id: "" };

export default function CompaniesPage() {
  const me = useUser();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [plans, setPlans] = useState<{ id: string; name: string }[]>([]);
  const [durations, setDurations] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ ...EMPTY });
  const [submitting, setSubmitting] = useState(false);

  // Manage-users (password reset) panel
  const [usersFor, setUsersFor] = useState<Company | null>(null);
  const [companyUsers, setCompanyUsers] = useState<CompanyUser[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);

  // Edit-company panel
  const [editing, setEditing] = useState<Company | null>(null);
  const [editForm, setEditForm] = useState({ company_name: "", owner_name: "", owner_email: "", phone: "", password: "" });
  const [savingEdit, setSavingEdit] = useState(false);

  // Plan filter (seeded from ?plan= so the super-admin dashboard can deep-link).
  const sp = useSearchParams();
  const [filterPlan, setFilterPlan] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  useEffect(() => { setFilterPlan(sp.get("plan") ?? ""); }, [sp]);
  // Jump back to page 1 whenever the search / plan filter changes.
  useEffect(() => { setPage(1); }, [search, filterPlan]);

  const isSuper = !!me.is_super_admin;

  function viewDashboard(c: Company) {
    const token = getToken();
    if (!token) return;
    api.admin.impersonate(token, c.id)
      .then((res) => {
        // Keep the admin token, run the app as this client, hard-reload so the
        // whole app re-fetches /auth/me as them.
        startImpersonation(token, res.token);
        window.location.href = "/dashboard";
      })
      .catch((err) => setError((err as ApiError).message));
  }

  function openEdit(c: Company) {
    setEditing(c);
    setEditForm({ company_name: c.name, owner_name: c.owner_name ?? "", owner_email: c.owner_email ?? "", phone: "", password: "" });
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    const token = getToken();
    if (!token || !editing) return;
    setSavingEdit(true);
    setError(null);
    try {
      const body: { company_name?: string; owner_name?: string; owner_email?: string; phone?: string; password?: string } = {
        company_name: editForm.company_name,
        owner_name: editForm.owner_name,
        owner_email: editForm.owner_email,
      };
      if (editForm.phone) body.phone = editForm.phone;
      if (editForm.password) body.password = editForm.password;
      const res = await api.admin.updateCompany(token, editing.id, body);
      flash(res.message);
      setEditing(null);
      await load();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSavingEdit(false);
    }
  }

  async function openUsers(c: Company) {
    const token = getToken();
    if (!token) return;
    setUsersFor(c);
    setCompanyUsers([]);
    setUsersLoading(true);
    try {
      const res = await api.admin.companyUsers(token, c.id);
      setCompanyUsers(res.users);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setUsersLoading(false);
    }
  }

  async function resetPassword(u: CompanyUser) {
    const token = getToken();
    if (!token || !usersFor) return;
    const pw = window.prompt(`New password for ${u.name} (${u.role}) — min 8 characters:`);
    if (!pw) return;
    if (pw.length < 8) { setError("Password must be at least 8 characters."); return; }
    try {
      const res = await api.admin.resetUserPassword(token, usersFor.id, u.id, pw);
      flash(res.message);
    } catch (err) {
      setError((err as ApiError).message);
    }
  }

  const load = useCallback(async () => {
    const token = getToken();
    if (!token) return;
    setLoading(true);
    try {
      const res = await api.admin.companies(token);
      setCompanies(res.companies);
      setPlans(res.plans ?? []);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setLoading(false);
    }
  }, []);

  async function changeLocationLimit(c: Company) {
    const token = getToken();
    if (!token) return;
    const cur = c.location_limit_override == null ? "" : (c.location_limit_override < 0 ? "unlimited" : String(c.location_limit_override));
    const raw = window.prompt(
      `GBP location limit for "${c.name}"\n\nEnter a number (e.g. 5), "unlimited", or leave blank to use the plan's limit.\nThis overrides the subscription plan for this client.`,
      cur,
    );
    if (raw === null) return; // cancelled
    const v = raw.trim();
    const payload: number | "unlimited" | null = v === "" ? null : (/^unlimited$/i.test(v) ? "unlimited" : Number(v));
    if (payload !== null && payload !== "unlimited" && (!Number.isFinite(payload) || payload < 0)) {
      setError("Enter a non-negative number, 'unlimited', or leave blank.");
      return;
    }
    try {
      await api.admin.setLocationLimit(token, c.id, payload);
      flash("Location limit updated.");
      await load();
    } catch (err) {
      setError((err as ApiError).message);
    }
  }

  async function resetLocations(c: Company) {
    const token = getToken();
    if (!token) return;
    if (!confirm(`Reset connected GBP locations to 0 for "${c.name}"?\n\nThis frees every location slot so the client starts fresh. Their location LIMIT stays the same — they just reconnect the locations they want. This cannot be undone.`)) return;
    try {
      const res = await api.admin.resetLocations(token, c.id);
      flash(res.message);
      await load();
    } catch (err) {
      setError((err as ApiError).message);
    }
  }

  async function changePlan(c: Company, planId: string, durationMonths?: number) {
    const token = getToken();
    if (!token) return; // empty planId is valid — it means "— No plan —" (remove plan)
    try {
      await api.admin.assignPlan(token, c.id, planId, planId ? (durationMonths ?? durationFor(c)) : undefined);
      flash(planId ? "Plan updated." : "Plan removed.");
      await load();
    } catch (err) {
      setError((err as ApiError).message);
    }
  }
  // Super admin picks the plan DURATION per company (default 1 month). Changing
  // it re-assigns the current plan for that duration.
  // Prefer a duration the admin just picked this session; otherwise show the
  // company's ACTUAL current plan duration from the server (fixes the dropdown
  // snapping back to "1 month" after a refresh), defaulting to 1 only if none.
  function durationFor(c: Company): number { return durations[c.id] ?? c.plan_months ?? 1; }
  function changeDuration(c: Company, months: number) {
    setDurations((d) => ({ ...d, [c.id]: months }));
    if (c.plan_id) changePlan(c, c.plan_id, months);
  }

  useEffect(() => { if (isSuper) load(); else setLoading(false); }, [isSuper, load]);

  function flash(msg: string) {
    setNotice(msg);
    setTimeout(() => setNotice(null), 3500);
  }

  async function addCompany(e: React.FormEvent) {
    e.preventDefault();
    const token = getToken();
    if (!token) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.admin.createCompany(token, {
        company_name: form.company_name,
        owner_name: form.owner_name,
        owner_email: form.owner_email,
        password: form.password,
        phone: form.phone || undefined,
        plan_id: form.plan_id || undefined,
      });
      setShowAdd(false);
      setForm({ ...EMPTY });
      flash(`Company "${form.company_name}" created.`);
      await load();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleCompany(c: Company) {
    const token = getToken();
    if (!token) return;
    try {
      const res = await api.admin.toggleCompany(token, c.id);
      setCompanies((prev) => prev.map((x) => (x.id === c.id ? { ...x, status: res.status } : x)));
      flash(res.message);
    } catch (err) {
      setError((err as ApiError).message);
    }
  }

  async function toggleLeadFlow(c: Company) {
    const token = getToken();
    if (!token) return;
    const next = !c.lead_flow_enabled;
    try {
      const res = await api.admin.setLeadFlow(token, c.id, next);
      setCompanies((prev) => prev.map((x) => (x.id === c.id ? { ...x, lead_flow_enabled: res.lead_flow_enabled } : x)));
      flash(res.message);
    } catch (err) {
      setError((err as ApiError).message);
    }
  }

  async function topUpCredits(c: Company) {
    const token = getToken();
    if (!token) return;
    const amt = prompt(`Add AI credits to ${c.name}:`, "100");
    if (!amt) return;
    const n = parseInt(amt, 10);
    if (!n || n < 1) return;
    try {
      const r = await api.admin.addCredits(token, c.id, n);
      flash(`${r.message} New balance: ${r.balance}`);
    } catch (err) {
      setError((err as ApiError).message);
    }
  }

  async function removeCompany(c: Company) {
    const token = getToken();
    if (!token) return;
    if (!confirm(`Delete company "${c.name}" and all its data? This cannot be undone.`)) return;
    try {
      await api.admin.removeCompany(token, c.id);
      setCompanies((prev) => prev.filter((x) => x.id !== c.id));
      flash("Company deleted.");
    } catch (err) {
      setError((err as ApiError).message);
    }
  }

  if (!isSuper) {
    return (
      <div>
        <PageHeader title="Companies" />
        <div className="panel"><p className="muted">This area is for the platform super admin only.</p></div>
      </div>
    );
  }

  const active = companies.filter((c) => c.status !== "suspended").length;
  const byPlan = !filterPlan
    ? companies
    : filterPlan === "__none__"
      ? companies.filter((c) => !c.plan_name)
      : companies.filter((c) => c.plan_name === filterPlan);
  const q = search.trim().toLowerCase();
  const filtered = !q
    ? byPlan
    : byPlan.filter((c) =>
        [c.name, c.owner_name, c.owner_email, c.plan_name]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q))
      );

  // Client-side pagination — 15 companies per page.
  const PER_PAGE = 15;
  const totalPages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  const pageSafe = Math.min(page, totalPages);
  const paged = filtered.slice((pageSafe - 1) * PER_PAGE, pageSafe * PER_PAGE);

  return (
    <div>
      <PageHeader
        title="Companies"
        subtitle="Every company (workspace) on the platform."
        action={<button className="btn" onClick={() => setShowAdd(true)}>+ Add company</button>}
      />

      {error && <div className="error">{error}</div>}
      {notice && <div className="panel" style={{ background: "#e7f7ef", color: "#0a7d47", marginBottom: 16 }}>{notice}</div>}

      <div className="stat-cards">
        <div className="stat-card"><div className="ic" style={{ background: "#e7f0ff" }}>🏢</div><div><div className="sc-label">Companies</div><div className="sc-value">{companies.length}</div></div></div>
        <div className="stat-card"><div className="ic" style={{ background: "#e7f7ef" }}>✅</div><div><div className="sc-label">Active</div><div className="sc-value">{active}</div></div></div>
        <div className="stat-card"><div className="ic" style={{ background: "#fdecec" }}>⛔</div><div><div className="sc-label">Suspended</div><div className="sc-value">{companies.length - active}</div></div></div>
      </div>

      {/* Filter by plan (also deep-linked from the dashboard) */}
      {companies.length > 0 && (
        <div className="panel" style={{ padding: 12, marginBottom: 14, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ position: "relative", flex: "1 1 240px", minWidth: 200 }}>
            <span style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", fontSize: 13, opacity: .5 }}>🔍</span>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search company, owner or email…"
              style={{ width: "100%", padding: "9px 32px 9px 32px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 13 }}
            />
            {search && (
              <button onClick={() => setSearch("")} title="Clear search" aria-label="Clear search"
                style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", fontSize: 15, color: "var(--muted)", lineHeight: 1 }}>×</button>
            )}
          </div>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Plan</span>
          <select value={filterPlan} onChange={(e) => setFilterPlan(e.target.value)}
            style={{ padding: "8px 10px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 13 }}>
            <option value="">All plans ({companies.length})</option>
            {plans.map((p) => (
              <option key={p.id} value={p.name}>{p.name} ({companies.filter((c) => c.plan_name === p.name).length})</option>
            ))}
            {companies.some((c) => !c.plan_name) && <option value="__none__">No plan ({companies.filter((c) => !c.plan_name).length})</option>}
          </select>
          {filterPlan && <button className="btn-mini" onClick={() => setFilterPlan("")}>Clear filter</button>}
          <span className="muted" style={{ fontSize: 12, marginLeft: "auto" }}>Showing {filtered.length} of {companies.length}</span>
        </div>
      )}

      {loading ? (
        <LoadingBlock label="Loading companies…" />
      ) : companies.length === 0 ? (
        <div className="panel" style={{ textAlign: "center", padding: 40 }}>
          <div style={{ fontSize: 40 }}>🏢</div>
          <h3 style={{ margin: "12px 0 4px" }}>No companies yet</h3>
          <p className="muted" style={{ marginBottom: 16 }}>Create the first company workspace.</p>
          <button className="btn" onClick={() => setShowAdd(true)}>Add company</button>
        </div>
      ) : (
        <div className="panel" style={{ padding: 0, overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 760 }}>
            <thead>
              <tr style={{ textAlign: "left", fontSize: 12, color: "#667781", background: "#f8fafb", borderBottom: "1px solid #eef1f2" }}>
                <th style={{ padding: "12px 14px", width: 48, textAlign: "right" }}>#</th>
                <th style={{ padding: "12px 14px" }}>Company</th>
                <th style={{ padding: "12px 14px" }}>Owner</th>
                <th style={{ padding: "12px 14px" }}>Plan</th>
                <th style={{ padding: "12px 14px" }}>Agents</th>
                <th style={{ padding: "12px 14px" }}>Status</th>
                <th style={{ padding: "12px 14px", textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr><td colSpan={7} style={{ padding: "24px 14px", textAlign: "center" }}><span className="muted">{q ? "No companies match your search." : "No companies on this plan."}</span></td></tr>
              )}
              {paged.map((c, i) => (
                <tr key={c.id} style={{ borderBottom: "1px solid #f4f6f7" }}>
                  <td style={{ padding: "12px 14px", textAlign: "right", color: "#8a97a3", fontSize: 13, fontVariantNumeric: "tabular-nums" }}>{(pageSafe - 1) * PER_PAGE + i + 1}</td>
                  <td style={{ padding: "12px 14px", fontWeight: 600 }}>
                    <button type="button" onClick={() => viewDashboard(c)} title="Open this client's dashboard"
                      style={{ background: "none", border: "none", padding: 0, font: "inherit", fontWeight: 600, color: "var(--accent-dark)", cursor: "pointer", textAlign: "left" }}>
                      {c.name}
                    </button>
                  </td>
                  <td style={{ padding: "12px 14px" }}>
                    <div style={{ fontSize: 13 }}>{c.owner_name ?? "—"}</div>
                    <div className="muted" style={{ fontSize: 12 }}>{c.owner_email}</div>
                  </td>
                  <td style={{ padding: "12px 14px" }}>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                      <select value={c.plan_id ?? ""} onChange={(e) => changePlan(c, e.target.value)}
                        style={{ padding: "6px 8px", border: "1px solid var(--border)", borderRadius: 8, fontSize: 13, maxWidth: 150 }}>
                        <option value="">— No plan —</option>
                        {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                      {/* Plan DURATION — the admin chooses how long this plan runs. */}
                      <select value={durationFor(c)} onChange={(e) => changeDuration(c, Number(e.target.value))}
                        disabled={!c.plan_id} title="Plan duration"
                        style={{ padding: "6px 8px", border: "1px solid var(--border)", borderRadius: 8, fontSize: 13, opacity: c.plan_id ? 1 : 0.5 }}>
                        <option value={1}>1 month</option>
                        <option value={3}>3 months</option>
                        <option value={6}>6 months</option>
                        <option value={12}>12 months</option>
                        {/* Keep a non-standard current duration (e.g. 4) selectable so it
                            doesn't silently display as "1 month". */}
                        {![1, 3, 6, 12].includes(durationFor(c)) && (
                          <option value={durationFor(c)}>{durationFor(c)} months</option>
                        )}
                      </select>
                    </div>
                    {/* Custom GBP location limit (overrides the plan). */}
                    <div style={{ marginTop: 6, fontSize: 11.5, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <span className="muted">📍 Locations:</span>
                      <strong>{c.location_limit_effective == null ? "∞" : c.location_limit_effective}</strong>
                      {c.location_limit_override != null && (
                        <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 6px", borderRadius: 999, background: "#eef1ff", color: "var(--accent)" }}>custom</span>
                      )}
                      <button className="btn-mini" style={{ padding: "2px 8px", fontSize: 11 }} onClick={() => changeLocationLimit(c)}>Set limit</button>
                      <button className="btn-mini" style={{ padding: "2px 8px", fontSize: 11, color: "#c53030" }} title="Free all slots — reset connected locations to 0" onClick={() => resetLocations(c)}>Reset to 0</button>
                    </div>
                  </td>
                  <td style={{ padding: "12px 14px", fontVariantNumeric: "tabular-nums" }}>
                    {c.agents_used ?? 0}{c.agents_limit != null ? ` / ${c.agents_limit}` : " / ∞"}
                  </td>
                  <td style={{ padding: "12px 14px" }}>
                    <span style={{
                      background: c.status === "suspended" ? "#fdecec" : "#e7f7ef",
                      color: c.status === "suspended" ? "#c53030" : "#0a7d47",
                      padding: "3px 10px", borderRadius: 999, fontSize: 12, fontWeight: 600, textTransform: "capitalize",
                    }}>{c.status}</span>
                  </td>
                  <td style={{ padding: "12px 14px" }}>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                      <button className="btn-mini" style={{ background: "var(--accent)", color: "#fff", border: "none" }} title="Open this client's dashboard" onClick={() => viewDashboard(c)}>View</button>
                      <button className="btn-mini" onClick={() => openEdit(c)}>Edit</button>
                      <button className="btn-mini" onClick={() => openUsers(c)}>Users</button>
                      <button className="btn-mini" onClick={() => topUpCredits(c)}>+ Credits</button>
                      <button className="btn-mini" title="Give this company the one-click GBP Lead Automation WhatsApp funnel (shown on their Chatbot page)"
                        style={c.lead_flow_enabled
                          ? { background: "#16a34a", color: "#fff", border: "none" }
                          : { color: "var(--accent)", border: "1px solid var(--accent)" }}
                        onClick={() => toggleLeadFlow(c)}>
                        ⚡ Lead Automation: {c.lead_flow_enabled ? "ON" : "OFF"}
                      </button>
                      <button className="btn-mini" onClick={() => toggleCompany(c)}>{c.status === "suspended" ? "Reactivate" : "Suspend"}</button>
                      <button className="btn-mini" style={{ color: "#c53030" }} onClick={() => removeCompany(c)}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {totalPages > 1 && (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10, padding: "12px 14px", borderTop: "1px solid #eef1f2" }}>
              <span className="muted" style={{ fontSize: 13 }}>
                Page {pageSafe} of {totalPages} · showing {paged.length} of {filtered.length}
              </span>
              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <button className="btn-mini" disabled={pageSafe <= 1} onClick={() => setPage(1)}>« First</button>
                <button className="btn-mini" disabled={pageSafe <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>‹ Prev</button>
                {Array.from({ length: totalPages }, (_, idx) => idx + 1)
                  .filter((n) => n === 1 || n === totalPages || Math.abs(n - pageSafe) <= 1)
                  .reduce<number[]>((acc, n) => { if (acc.length && n - acc[acc.length - 1] > 1) acc.push(-1); acc.push(n); return acc; }, [])
                  .map((n, idx) => n === -1
                    ? <span key={`gap${idx}`} className="muted" style={{ padding: "0 2px" }}>…</span>
                    : <button key={n} className="btn-mini" onClick={() => setPage(n)}
                        style={n === pageSafe ? { background: "var(--accent)", color: "#fff", border: "none" } : undefined}>{n}</button>)}
                <button className="btn-mini" disabled={pageSafe >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>Next ›</button>
                <button className="btn-mini" disabled={pageSafe >= totalPages} onClick={() => setPage(totalPages)}>Last »</button>
              </div>
            </div>
          )}
        </div>
      )}

      {editing && (
        <div className="msg-info-overlay" onClick={() => setEditing(null)}>
          <div className="msg-info-panel" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 style={{ marginTop: 0 }}>Edit company</h2>
              <button className="btn-mini" onClick={() => setEditing(null)}>Close</button>
            </div>
            <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>Update the company &amp; its owner (admin) account.</p>
            <form onSubmit={saveEdit}>
              <div className="field">
                <label>Company name</label>
                <input value={editForm.company_name} onChange={(e) => setEditForm((f) => ({ ...f, company_name: e.target.value }))} required />
              </div>
              <div className="field">
                <label>Owner name</label>
                <input value={editForm.owner_name} onChange={(e) => setEditForm((f) => ({ ...f, owner_name: e.target.value }))} required />
              </div>
              <div className="field">
                <label>Owner email</label>
                <input type="email" value={editForm.owner_email} onChange={(e) => setEditForm((f) => ({ ...f, owner_email: e.target.value }))} required />
              </div>
              <div className="field">
                <label>Mobile <span className="muted">(leave blank to keep)</span></label>
                <input value={editForm.phone} onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))} placeholder="+91…" />
              </div>
              <div className="field">
                <label>New password <span className="muted">(leave blank to keep)</span></label>
                <input type="text" value={editForm.password} onChange={(e) => setEditForm((f) => ({ ...f, password: e.target.value }))} minLength={8} placeholder="Min 8 characters" />
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                <button className="btn" disabled={savingEdit}>{savingEdit ? "Saving…" : "Save changes"}</button>
                <button type="button" className="btn-mini" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {usersFor && (
        <div className="msg-info-overlay" onClick={() => setUsersFor(null)}>
          <div className="msg-info-panel" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 style={{ marginTop: 0 }}>{usersFor.name} — users</h2>
              <button className="btn-mini" onClick={() => setUsersFor(null)}>Close</button>
            </div>
            <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>Reset the login password for the Admin (owner) or any Agent of this company.</p>
            {usersLoading ? (
              <LoadingBlock label="Loading users…" />
            ) : companyUsers.length === 0 ? (
              <p className="muted">No users found.</p>
            ) : (
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <tbody>
                  {companyUsers.map((u) => (
                    <tr key={u.id} style={{ borderBottom: "1px solid #f4f6f7" }}>
                      <td style={{ padding: "10px 6px" }}>
                        <div style={{ fontWeight: 600 }}>{u.name} <span style={{ background: u.role === "Admin" ? "#e7f0ff" : "#eef1f2", color: u.role === "Admin" ? "#1877f2" : "#54656f", padding: "1px 8px", borderRadius: 999, fontSize: 11, fontWeight: 700, marginLeft: 6 }}>{u.role}</span></div>
                        <div className="muted" style={{ fontSize: 12 }}>{u.email}</div>
                      </td>
                      <td style={{ padding: "10px 6px", textAlign: "right" }}>
                        <button className="btn-mini" onClick={() => resetPassword(u)}>Reset password</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {showAdd && (
        <div className="msg-info-overlay" onClick={() => setShowAdd(false)}>
          <div className="msg-info-panel" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
            <h2 style={{ marginTop: 0 }}>Add company</h2>
            <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>Creates a workspace and its owner (admin) account.</p>
            <form onSubmit={addCompany}>
              <div className="field">
                <label>Company name</label>
                <input value={form.company_name} onChange={(e) => setForm((f) => ({ ...f, company_name: e.target.value }))} required placeholder="Acme Realty" />
              </div>
              <div className="field">
                <label>Owner name</label>
                <input value={form.owner_name} onChange={(e) => setForm((f) => ({ ...f, owner_name: e.target.value }))} required placeholder="Jane Doe" />
              </div>
              <div className="field">
                <label>Owner email</label>
                <input type="email" value={form.owner_email} onChange={(e) => setForm((f) => ({ ...f, owner_email: e.target.value }))} required placeholder="owner@acme.com" />
              </div>
              <div className="field">
                <label>Temporary password</label>
                <input type="text" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} required minLength={8} placeholder="Min 8 characters" />
              </div>
              <div className="field">
                <label>Phone <span className="muted">(optional)</span></label>
                <input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} placeholder="+91…" />
              </div>
              <div className="field">
                <label>Subscription plan</label>
                <select value={form.plan_id} onChange={(e) => setForm((f) => ({ ...f, plan_id: e.target.value }))}>
                  <option value="">— No plan (unlimited) —</option>
                  {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <span className="muted" style={{ fontSize: 12 }}>Controls the company&apos;s agent limit &amp; feature access.</span>
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                <button className="btn" disabled={submitting}>{submitting ? "Creating…" : "Create company"}</button>
                <button type="button" className="btn-mini" onClick={() => setShowAdd(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
