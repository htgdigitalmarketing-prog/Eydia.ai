"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type BdmUser } from "@/lib/api";
import { getToken } from "@/lib/auth";
import { useUser } from "@/lib/user-context";
import { PageHeader } from "@/components/PageHeader";
import { LoadingBlock } from "@/components/Preloader";

const EMPTY = { name: "", email: "", password: "", phone: "" };

export default function BdmTeamPage() {
  const me = useUser();
  const [bdms, setBdms] = useState<BdmUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ ...EMPTY });
  const [submitting, setSubmitting] = useState(false);

  const [editing, setEditing] = useState<BdmUser | null>(null);
  const [editForm, setEditForm] = useState({ name: "", email: "", phone: "", password: "", status: "active" });
  const [savingEdit, setSavingEdit] = useState(false);

  const load = useCallback(() => {
    const token = getToken();
    if (!token) return;
    setLoading(true);
    api.admin.bdms(token)
      .then((res) => { setBdms(res.bdms); setError(null); })
      .catch((err) => setError((err as ApiError).message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  async function addBdm(e: React.FormEvent) {
    e.preventDefault();
    const token = getToken();
    if (!token) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.admin.createBdm(token, form);
      setNotice(`BDM "${form.name}" created. They can sign in with that email & password.`);
      setForm({ ...EMPTY });
      setShowAdd(false);
      load();
    } catch (err) {
      const e2 = err as ApiError;
      setError(e2.errors ? Object.values(e2.errors).flat().join(" ") : e2.message);
    } finally {
      setSubmitting(false);
    }
  }

  function openEdit(b: BdmUser) {
    setEditing(b);
    setEditForm({ name: b.name, email: b.email, phone: b.phone ?? "", password: "", status: b.status });
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    const token = getToken();
    if (!token || !editing) return;
    setSavingEdit(true);
    setError(null);
    try {
      const body: { name?: string; email?: string; phone?: string; status?: string; password?: string } = {
        name: editForm.name, email: editForm.email, phone: editForm.phone, status: editForm.status,
      };
      if (editForm.password) body.password = editForm.password;
      await api.admin.updateBdm(token, editing.id, body);
      setNotice(`Updated ${editForm.name}.`);
      setEditing(null);
      load();
    } catch (err) {
      const e2 = err as ApiError;
      setError(e2.errors ? Object.values(e2.errors).flat().join(" ") : e2.message);
    } finally {
      setSavingEdit(false);
    }
  }

  async function removeBdm(b: BdmUser) {
    const token = getToken();
    if (!token) return;
    if (!window.confirm(`Remove BDM "${b.name}"? They will no longer be able to sign in.`)) return;
    try {
      await api.admin.removeBdm(token, b.id);
      setNotice(`Removed ${b.name}.`);
      load();
    } catch (err) {
      setError((err as ApiError).message);
    }
  }

  if (!me.is_super_admin) {
    return <div className="card" style={{ padding: 30, textAlign: "center" }}>This page is for the platform admin only.</div>;
  }

  return (
    <div>
      <PageHeader
        title="BDM Team"
        subtitle="Create and manage Business Development Manager logins. Each BDM signs in with their own email & password and works the marketing-lead desk."
        action={<button className="btn" onClick={() => { setShowAdd((v) => !v); setError(null); }} style={{ padding: "8px 16px" }}>{showAdd ? "Cancel" : "+ Add BDM"}</button>}
      />

      {error && <div className="error" style={{ marginBottom: 12 }}>{error}</div>}
      {notice && (
        <div className="panel" style={{ background: "#e7f7ef", borderColor: "#b6e6cd", color: "#0a7d47", padding: "8px 14px", fontSize: 13, marginBottom: 12 }}>
          {notice}
        </div>
      )}

      {showAdd && (
        <div className="card" style={{ padding: 18, marginBottom: 16 }}>
          <form onSubmit={addBdm}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
              <div className="field"><label>Name</label>
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required placeholder="e.g. Ravi Kumar" /></div>
              <div className="field"><label>Email (login id)</label>
                <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required placeholder="ravi@eydia.ai" /></div>
              <div className="field"><label>Password</label>
                <input value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required minLength={8} placeholder="min 8 characters" /></div>
              <div className="field"><label>Phone (optional)</label>
                <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+91 98765 43210" /></div>
            </div>
            <div style={{ marginTop: 10 }}>
              <button className="btn" disabled={submitting}>{submitting ? "Creating…" : "Create BDM login"}</button>
            </div>
          </form>
        </div>
      )}

      {loading ? (
        <LoadingBlock label="Loading BDM team…" />
      ) : bdms.length === 0 ? (
        <div className="card" style={{ padding: 40, textAlign: "center", color: "var(--muted)" }}>
          No BDMs yet. Click “+ Add BDM” to create the first login.
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          {bdms.map((b) => (
            <div key={b.id} className="card" style={{ padding: 16, display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <strong style={{ fontSize: 16 }}>{b.name}</strong>
                  <span style={{
                    fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 999,
                    background: b.status === "active" ? "#dcfce7" : "#fee2e2",
                    color: b.status === "active" ? "#15803d" : "#b91c1c",
                  }}>{b.status === "active" ? "Active" : "Disabled"}</span>
                </div>
                <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                  ✉ {b.email}{b.phone ? ` · 📞 ${b.phone}` : ""}
                </div>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  {b.last_login_at ? `Last login ${new Date(b.last_login_at).toLocaleString("en-IN")}` : "Never signed in"}
                </div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn-ghost" onClick={() => openEdit(b)} style={{ padding: "7px 14px" }}>Edit</button>
                <button className="btn-ghost" onClick={() => removeBdm(b)} style={{ padding: "7px 14px", color: "#b91c1c" }}>Remove</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <div className="msg-info-overlay" onClick={() => setEditing(null)}>
          <div className="msg-info-panel" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460, width: "100%" }}>
            <form onSubmit={saveEdit} style={{ padding: 18 }}>
              <h3 style={{ margin: "0 0 12px" }}>Edit BDM — {editing.name}</h3>
              <div className="field"><label>Name</label>
                <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} required /></div>
              <div className="field"><label>Email (login id)</label>
                <input type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} required /></div>
              <div className="field"><label>Phone</label>
                <input value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} /></div>
              <div className="field"><label>Status</label>
                <select value={editForm.status} onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}>
                  <option value="active">Active</option>
                  <option value="disabled">Disabled</option>
                </select></div>
              <div className="field"><label>New password (leave blank to keep)</label>
                <input value={editForm.password} onChange={(e) => setEditForm({ ...editForm, password: e.target.value })} placeholder="••••••••" /></div>
              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 6 }}>
                <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
                <button className="btn" disabled={savingEdit}>{savingEdit ? "Saving…" : "Save changes"}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
