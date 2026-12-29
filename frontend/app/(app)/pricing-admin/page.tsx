"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError, AdminBillingSettings, AdminCoupon } from "@/lib/api";
import { getToken } from "@/lib/auth";
import { useUser } from "@/lib/user-context";
import { PageHeader } from "@/components/PageHeader";

const EMPTY_COUPON = { code: "", type: "percent", value: "", max_discount: "", min_amount: "", max_uses: "", expires_at: "", is_active: true };

export default function PricingAdminPage() {
  const user = useUser();
  const [settings, setSettings] = useState<AdminBillingSettings | null>(null);
  const [coupons, setCoupons] = useState<AdminCoupon[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ ...EMPTY_COUPON });

  const load = useCallback(async () => {
    const t = getToken();
    if (!t) return;
    try {
      const [s, c] = await Promise.all([api.admin.billingSettings(t), api.admin.coupons(t)]);
      setSettings(s.settings);
      setCoupons(c.coupons);
    } catch (e) { setError((e as ApiError).message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!user.is_super_admin) return <div className="panel" style={{ textAlign: "center", padding: 40 }}>Super admin only.</div>;
  if (!settings) return <div className="panel">Loading…</div>;

  function setSetting<K extends keyof AdminBillingSettings>(key: K, value: AdminBillingSettings[K]) {
    setSettings((s) => (s ? { ...s, [key]: value } : s));
  }
  function setCycleDiscount(cycle: string, pct: number) {
    setSettings((s) => (s ? { ...s, cycle_discounts: { ...s.cycle_discounts, [cycle]: pct } } : s));
  }
  function toggleCycle(cycle: string, on: boolean) {
    setSettings((s) => {
      if (!s) return s;
      const set = new Set(s.enabled_cycles);
      if (on) set.add(cycle); else set.delete(cycle);
      return { ...s, enabled_cycles: s.available_cycles.map((c) => c.key).filter((k) => set.has(k)) };
    });
  }

  async function saveSettings() {
    const t = getToken();
    if (!t || !settings) return;
    setError(null); setNotice(null);
    try {
      const res = await api.admin.updateBillingSettings(t, {
        cycle_discounts: settings.cycle_discounts,
        enabled_cycles: settings.enabled_cycles,
        offer_label: settings.offer_label,
        offer_ends_at: settings.offer_ends_at,
        offer_active: settings.offer_active,
        location_price: settings.location_price,
        location_gst_rate: settings.location_gst_rate,
      });
      setSettings(res.settings);
      setNotice("Pricing settings saved.");
    } catch (e) { setError((e as ApiError).message); }
  }

  async function createCoupon(e: React.FormEvent) {
    e.preventDefault();
    const t = getToken();
    if (!t) return;
    setError(null); setNotice(null);
    try {
      const body: Record<string, unknown> = {
        code: form.code, type: form.type, value: Number(form.value),
        is_active: form.is_active,
      };
      if (form.max_discount) body.max_discount = Number(form.max_discount);
      if (form.min_amount) body.min_amount = Number(form.min_amount);
      if (form.max_uses) body.max_uses = Number(form.max_uses);
      // The input holds a local "YYYY-MM-DDTHH:mm" string; send it as ISO.
      if (form.expires_at) body.expires_at = new Date(form.expires_at).toISOString();
      await api.admin.createCoupon(t, body);
      setForm({ ...EMPTY_COUPON });
      setNotice("Coupon created.");
      await load();
    } catch (err) {
      const e2 = err as ApiError;
      setError(e2.errors ? Object.values(e2.errors).flat().join(". ") : e2.message);
    }
  }

  async function deleteCoupon(id: string) {
    const t = getToken();
    if (!t || !confirm("Delete this coupon?")) return;
    try { await api.admin.deleteCoupon(t, id); await load(); } catch (e) { setError((e as ApiError).message); }
  }

  // ISO → "YYYY-MM-DDTHH:mm" in the admin's LOCAL time, for datetime-local inputs.
  const toLocal = (iso: string | null) => {
    if (!iso) return "";
    const d = new Date(iso);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };

  return (
    <>
      <PageHeader title="Pricing & Coupons" subtitle="Per-cycle discounts, the launch-offer countdown, and coupon codes — all live on the pricing page." />
      {notice && <div className="panel" style={{ background: "#e7f7ef", borderColor: "#b6e6cd", color: "#0a7d47" }}>{notice}</div>}
      {error && <div className="error">{error}</div>}

      {/* Cycle discounts */}
      <div className="panel">
        <h2>Billing cycles &amp; discounts</h2>
        <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>Discount % applies to every plan for that cycle. Untick a cycle to hide it on the pricing page.</p>
        <div style={{ display: "grid", gap: 10 }}>
          {settings.available_cycles.map((c) => (
            <div key={c.key} style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 160 }}>
                <input type="checkbox" checked={settings.enabled_cycles.includes(c.key)} onChange={(e) => toggleCycle(c.key, e.target.checked)} />
                <strong>{c.label}</strong> <span className="muted" style={{ fontSize: 12 }}>({c.months} mo)</span>
              </label>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input type="number" min={0} max={100} value={settings.cycle_discounts[c.key] ?? 0}
                  onChange={(e) => setCycleDiscount(c.key, Number(e.target.value))}
                  style={{ width: 90, padding: "8px 10px", border: "1px solid var(--border)", borderRadius: 8 }} />
                <span className="muted">% off</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Launch offer */}
      <div className="panel">
        <h2>Launch offer (countdown)</h2>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <input type="checkbox" checked={settings.offer_active} onChange={(e) => setSetting("offer_active", e.target.checked)} /> Offer active
          </label>
          <div className="field" style={{ margin: 0, flex: 1, minWidth: 220 }}>
            <label>Badge text</label>
            <input value={settings.offer_label ?? ""} onChange={(e) => setSetting("offer_label", e.target.value)} placeholder="LAUNCH PRICE — LIMITED TIME" />
          </div>
          <div className="field" style={{ margin: 0 }}>
            <label>Ends at</label>
            <input type="datetime-local" value={toLocal(settings.offer_ends_at)}
              onChange={(e) => setSetting("offer_ends_at", e.target.value ? new Date(e.target.value).toISOString() : null)} />
          </div>
        </div>
        {/* The countdown only shows on the pricing/billing pages while the offer is
            active AND the end date is still in the future. Warn if it won't show. */}
        {settings.offer_active && (!settings.offer_ends_at || new Date(settings.offer_ends_at).getTime() <= Date.now()) && (
          <div style={{ marginTop: 12, background: "#fef2f2", color: "#b42318", border: "1px solid #fecaca", borderRadius: 10, padding: "9px 13px", fontSize: 13 }}>
            ⚠️ The countdown is <strong>hidden</strong> because the end date is {settings.offer_ends_at ? "in the past" : "empty"}. Set a future “Ends at” date and save to make the launch offer &amp; countdown appear for customers.
          </div>
        )}
      </div>

      {/* Per-location add-on price */}
      <div className="panel">
        <h2>Extra location price</h2>
        <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
          Price of <strong>one</strong> extra Google Business Profile location. When a client&apos;s location slots are full,
          a <strong>Buy location</strong> button lets them purchase more at this price (online via Razorpay); each purchase raises their location limit.
          Set <strong>0</strong> to turn off selling extra locations.
        </p>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "flex-end" }}>
          <div className="field" style={{ margin: 0 }}>
            <label>Price per location (₹, incl. GST)</label>
            <input type="number" min={0} step="1" value={settings.location_price ?? 0}
              onChange={(e) => setSetting("location_price", Number(e.target.value))}
              placeholder="499" style={{ width: 160 }} />
          </div>
          <div className="field" style={{ margin: 0 }}>
            <label>GST rate (%)</label>
            <input type="number" min={0} max={100} value={settings.location_gst_rate ?? 18}
              onChange={(e) => setSetting("location_gst_rate", Number(e.target.value))}
              style={{ width: 110 }} />
          </div>
          {Number(settings.location_price) > 0 && (
            <div className="muted" style={{ fontSize: 13, paddingBottom: 8 }}>
              Example: 3 locations = <strong style={{ color: "var(--text)" }}>₹{(Number(settings.location_price) * 3).toLocaleString("en-IN")}</strong> (incl. GST)
            </div>
          )}
        </div>
      </div>

      <button className="btn" style={{ width: "auto", padding: "11px 26px" }} onClick={saveSettings}>Save pricing settings</button>

      {/* Coupons */}
      <div className="panel" style={{ marginTop: 18 }}>
        <h2>Coupons</h2>
        <form onSubmit={createCoupon} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 16 }}>
          <div className="field" style={{ margin: 0 }}><label>Code</label><input value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} required placeholder="LAUNCH50" style={{ width: 130 }} /></div>
          <div className="field" style={{ margin: 0 }}><label>Type</label>
            <select value={form.type} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))} style={{ padding: "9px 10px", border: "1px solid var(--border)", borderRadius: 8 }}>
              <option value="percent">% off</option><option value="flat">₹ flat</option>
            </select>
          </div>
          <div className="field" style={{ margin: 0 }}><label>Value</label><input type="number" min={0} value={form.value} onChange={(e) => setForm((f) => ({ ...f, value: e.target.value }))} required style={{ width: 90 }} /></div>
          <div className="field" style={{ margin: 0 }}><label>Max ₹ off</label><input type="number" min={0} value={form.max_discount} onChange={(e) => setForm((f) => ({ ...f, max_discount: e.target.value }))} placeholder="cap" style={{ width: 90 }} /></div>
          <div className="field" style={{ margin: 0 }}><label>Min ₹</label><input type="number" min={0} value={form.min_amount} onChange={(e) => setForm((f) => ({ ...f, min_amount: e.target.value }))} style={{ width: 90 }} /></div>
          <div className="field" style={{ margin: 0 }}><label>Max uses</label><input type="number" min={1} value={form.max_uses} onChange={(e) => setForm((f) => ({ ...f, max_uses: e.target.value }))} placeholder="∞" style={{ width: 80 }} /></div>
          <div className="field" style={{ margin: 0 }}><label>Expires <span className="muted">(optional)</span></label><input type="datetime-local" value={form.expires_at} onChange={(e) => setForm((f) => ({ ...f, expires_at: e.target.value }))} /></div>
          <button className="btn" style={{ width: "auto", padding: "10px 18px" }}>+ Add coupon</button>
        </form>

        {coupons.length === 0 ? <p className="muted">No coupons yet.</p> : (
          <div className="row" style={{ fontWeight: 600, fontSize: 13 }}>
            <span style={{ flex: 1 }}>Code</span><span style={{ flex: 1 }}>Discount</span><span style={{ flex: 1 }}>Used</span><span style={{ flex: 1 }}>Status</span><span style={{ width: 80 }} />
          </div>
        )}
        {coupons.map((c) => (
          <div key={c.id} className="row" style={{ alignItems: "center", fontSize: 13.5 }}>
            <span style={{ flex: 1, fontWeight: 700 }}>{c.code}</span>
            <span style={{ flex: 1 }}>{c.type === "percent" ? `${c.value}%${c.max_discount ? ` (max ₹${c.max_discount})` : ""}` : `₹${c.value}`}{c.min_amount ? ` · min ₹${c.min_amount}` : ""}</span>
            <span style={{ flex: 1 }}>{c.used_count}{c.max_uses ? ` / ${c.max_uses}` : ""}</span>
            <span style={{ flex: 1 }}>
              <span className="badge" style={{ background: c.live ? "#e7f7ef" : "#fdecec", color: c.live ? "#0a7d47" : "#c53030" }}>{c.live ? "Live" : "Off"}</span>
            </span>
            <span style={{ width: 80, textAlign: "right" }}><button className="btn-mini danger" onClick={() => deleteCoupon(c.id)}>Delete</button></span>
          </div>
        ))}
      </div>
    </>
  );
}
