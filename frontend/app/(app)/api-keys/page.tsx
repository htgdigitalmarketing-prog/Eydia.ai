"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError, ApiKeyItem, Company } from "@/lib/api";
import { getToken } from "@/lib/auth";
import { useUser } from "@/lib/user-context";
import { PageHeader } from "@/components/PageHeader";
import { toast, toastError, confirmDialog } from "@/lib/ui";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "https://api.eydia.in/api/v1";
const CRM_BASE = `${API_BASE}/crm`;

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";

export default function ApiKeysPage() {
  const me = useUser();
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [companies, setCompanies] = useState<Company[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [creating, setCreating] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [newKeyCompany, setNewKeyCompany] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    const token = getToken();
    if (!token) return;
    setLoading(true);
    try {
      const [res, comp] = await Promise.all([
        api.apiKeys.list(token),
        api.admin.companies(token).catch(() => ({ companies: [] as Company[], plans: [] })),
      ]);
      setKeys(res.keys);
      setCompanies(comp.companies ?? []);
    } catch (err) {
      toastError(err as ApiError);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (me.is_super_admin) load(); }, [load, me.is_super_admin]);

  async function createKey(e: React.FormEvent) {
    e.preventDefault();
    const token = getToken();
    if (!token || !name.trim() || !companyId) return;
    setCreating(true);
    try {
      const res = await api.apiKeys.create(token, name.trim(), companyId);
      setNewKey(res.key);
      setNewKeyCompany(res.company ?? null);
      setName("");
      setCompanyId("");
      await load();
    } catch (err) {
      toastError(err as ApiError);
    } finally {
      setCreating(false);
    }
  }

  async function revoke(k: ApiKeyItem) {
    const token = getToken();
    if (!token) return;
    if (!(await confirmDialog({ title: "Revoke this API key?", message: `"${k.name}" will stop working immediately for any CRM or app using it. This cannot be undone.`, confirmText: "Revoke key", danger: true }))) return;
    try {
      await api.apiKeys.revoke(token, k.id);
      toast("API key revoked.", "success");
      await load();
    } catch (err) {
      toastError(err as ApiError);
    }
  }

  function copyKey() {
    if (!newKey) return;
    try {
      navigator.clipboard.writeText(newKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard blocked — user can select manually */ }
  }

  const curlExample = `curl ${CRM_BASE}/ping \\
  -H "Authorization: Bearer YOUR_API_KEY"`;

  const sendExample = `curl -X POST ${CRM_BASE}/messages \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"to":"9198XXXXXXXX","type":"text","body":"Hello from our CRM 👋"}'`;

  if (!me.is_super_admin) {
    return (
      <div className="panel" style={{ padding: 30, textAlign: "center" }}>
        API key management is available to the platform admin only.
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="API keys & CRM integration" subtitle="Generate a separate API key for each customer. A key only ever exposes that customer's own data — safe to give them for their CRM." />

      {/* New key just created — shown once. */}
      {newKey && (
        <div className="panel" style={{ border: "1px solid #b6e6cd", background: "#f1fbf6", marginBottom: 16 }}>
          <h3 style={{ marginTop: 0 }}>✅ New API key{newKeyCompany ? ` for ${newKeyCompany}` : ""}</h3>
          <p className="muted" style={{ marginTop: 0 }}>
            Copy it now and give it to the customer — for security it is shown <strong>only once</strong> and cannot be viewed again. If lost, revoke it and create a new one.
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <code style={{ flex: 1, minWidth: 260, padding: "10px 12px", background: "#0b1324", color: "#d7ffe9", borderRadius: 8, fontSize: 13, wordBreak: "break-all" }}>{newKey}</code>
            <button className="btn" style={{ width: "auto", padding: "10px 18px" }} onClick={copyKey}>{copied ? "Copied ✓" : "Copy"}</button>
            <button className="btn-mini" onClick={() => { setNewKey(null); setNewKeyCompany(null); }}>Done</button>
          </div>
        </div>
      )}

      {/* Create a new key */}
      <div className="panel" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>Create an API key for a customer</h3>
        <form onSubmit={createKey} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <div className="field" style={{ flex: 1, minWidth: 220, marginBottom: 0 }}>
            <label>Customer (the key will only show this customer&apos;s data)</label>
            <select value={companyId} onChange={(e) => setCompanyId(e.target.value)} required>
              <option value="">Select a customer…</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}{c.owner_email ? ` (${c.owner_email})` : ""}</option>
              ))}
            </select>
          </div>
          <div className="field" style={{ flex: 1, minWidth: 200, marginBottom: 0 }}>
            <label>Key name (so you can recognise it)</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Their CRM, Zapier" maxLength={60} required />
          </div>
          <button className="btn" style={{ width: "auto", padding: "11px 22px" }} disabled={creating || !name.trim() || !companyId}>
            {creating ? "Creating…" : "➕ Generate key"}
          </button>
        </form>
        {companies.length === 0 && !loading && (
          <p className="muted" style={{ fontSize: 13, marginBottom: 0, marginTop: 10 }}>No customers found. Create a company first under Companies.</p>
        )}
      </div>

      {/* Existing keys */}
      <div className="panel" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>Customer API keys</h3>
        {loading ? (
          <p className="muted">Loading…</p>
        ) : keys.length === 0 ? (
          <p className="muted">No API keys yet. Pick a customer above and generate one.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
              <thead>
                <tr style={{ textAlign: "left", color: "var(--muted)" }}>
                  <th style={{ padding: "8px 6px" }}>Customer</th>
                  <th style={{ padding: "8px 6px" }}>Key name</th>
                  <th style={{ padding: "8px 6px" }}>Created</th>
                  <th style={{ padding: "8px 6px" }}>Last used</th>
                  <th style={{ padding: "8px 6px" }}></th>
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => (
                  <tr key={k.id} style={{ borderTop: "1px solid var(--border)" }}>
                    <td style={{ padding: "10px 6px", fontWeight: 600 }}>{k.company ?? "—"}</td>
                    <td style={{ padding: "10px 6px" }}>{k.name}</td>
                    <td style={{ padding: "10px 6px" }}>{fmt(k.created_at)}</td>
                    <td style={{ padding: "10px 6px" }}>{k.last_used_at ? fmt(k.last_used_at) : "Never"}</td>
                    <td style={{ padding: "10px 6px", textAlign: "right" }}>
                      <button className="btn-mini" style={{ color: "#c53030", borderColor: "#f3c2c2" }} onClick={() => revoke(k)}>Revoke</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Docs */}
      <div className="panel">
        <h3 style={{ marginTop: 0 }}>How to use your key</h3>
        <p className="muted" style={{ marginTop: 0 }}>
          Send the key in the <code>Authorization</code> header on every request. Base URL:
        </p>
        <code style={{ display: "block", padding: "10px 12px", background: "#0b1324", color: "#d7ffe9", borderRadius: 8, fontSize: 13, marginBottom: 14, wordBreak: "break-all" }}>{CRM_BASE}</code>

        <h4 style={{ margin: "14px 0 6px" }}>Test your key</h4>
        <pre style={{ padding: "12px", background: "#0b1324", color: "#d7ffe9", borderRadius: 8, fontSize: 12.5, overflowX: "auto" }}>{curlExample}</pre>

        <h4 style={{ margin: "14px 0 6px" }}>Send a WhatsApp message</h4>
        <pre style={{ padding: "12px", background: "#0b1324", color: "#d7ffe9", borderRadius: 8, fontSize: 12.5, overflowX: "auto" }}>{sendExample}</pre>

        <h4 style={{ margin: "14px 0 6px" }}>Available endpoints</h4>
        <ul className="muted" style={{ fontSize: 14, lineHeight: 1.8, margin: 0, paddingLeft: 18 }}>
          <li><code>GET /ping</code> — check the key works.</li>
          <li><code>GET /contacts?search=&amp;limit=</code> — list your contacts.</li>
          <li><code>POST /contacts</code> — add/update a contact: <code>{`{ phone, name?, email?, tags? }`}</code>.</li>
          <li><code>POST /messages</code> — send WhatsApp: <code>{`{ to, type: "text"|"template", body?, template?, language? }`}</code>.</li>
        </ul>
        <p className="muted" style={{ fontSize: 13, marginTop: 14 }}>
          Note: free-form text needs an open 24-hour WhatsApp window with that customer. To start a new
          conversation, send an approved <strong>template</strong> message instead.
        </p>
      </div>
    </div>
  );
}
