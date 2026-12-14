"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import { saveToken } from "@/lib/auth";
import { setProduct } from "@/lib/product-context";

/**
 * Sign up with EITHER a mobile number + WhatsApp OTP (primary, default) OR an
 * email + password. Both create the workspace and sign the user straight in;
 * extra company details can be filled later from the profile.
 */
export default function RegisterPage() {
  const router = useRouter();
  const [method, setMethod] = useState<"mobile" | "email">("mobile");

  // ── Shared: where to send the user after signup, and which product to scope ──
  function finishAndRoute() {
    const u = new URLSearchParams(window.location.search);
    const plan = u.get("plan");
    const dash = u.get("dash");
    const product = u.get("product");
    if (plan) { try { localStorage.setItem("eydia_selected_plan", plan); } catch { /* ignore */ } }
    if (product === "gbp" || product === "whatsapp") setProduct(product);
    else if (dash?.startsWith("/gbp")) setProduct("gbp");
    else if (dash?.startsWith("/whatsapp")) setProduct("whatsapp");
    router.push(dash && dash.startsWith("/") ? dash : "/dashboard");
  }
  function sourceFromUrl(): "HOME" | "GBP" | "WHATSAPP" {
    const u = new URLSearchParams(window.location.search);
    const dash = u.get("dash");
    const product = u.get("product");
    if (product === "gbp" || dash?.startsWith("/gbp")) return "GBP";
    if (product === "whatsapp" || dash?.startsWith("/whatsapp")) return "WHATSAPP";
    return "HOME";
  }

  return (
    <div className="auth-wrap">
      <div className="card">
        <div style={{ display: "flex", justifyContent: "center", marginBottom: 6 }}>
          <img src="/eydia-logo.png" alt="Eydia.ai — Automate · Engage · Grow" style={{ width: "100%", maxWidth: 210, height: "auto", display: "block" }} />
        </div>
        <p className="subtitle" style={{ textAlign: "center" }}>Create your account</p>

        {/* Method switcher — Mobile is primary/default; Email is the alternative. */}
        <div style={{ display: "flex", gap: 6, background: "var(--bg)", borderRadius: 12, padding: 4, margin: "4px 0 16px" }}>
          <button type="button" onClick={() => setMethod("mobile")}
            style={{ flex: 1, padding: "9px 10px", borderRadius: 9, border: "none", cursor: "pointer", fontSize: 13.5, fontWeight: 700,
              background: method === "mobile" ? "var(--card,#fff)" : "transparent", color: method === "mobile" ? "var(--accent-dark)" : "var(--muted)",
              boxShadow: method === "mobile" ? "0 1px 4px rgba(10,15,40,.1)" : "none" }}>
            📱 Mobile number
          </button>
          <button type="button" onClick={() => setMethod("email")}
            style={{ flex: 1, padding: "9px 10px", borderRadius: 9, border: "none", cursor: "pointer", fontSize: 13.5, fontWeight: 700,
              background: method === "email" ? "var(--card,#fff)" : "transparent", color: method === "email" ? "var(--accent-dark)" : "var(--muted)",
              boxShadow: method === "email" ? "0 1px 4px rgba(10,15,40,.1)" : "none" }}>
            ✉️ Email &amp; password
          </button>
        </div>

        {method === "mobile"
          ? <MobileSignup onDone={finishAndRoute} source={sourceFromUrl} />
          : <EmailSignup onDone={finishAndRoute} source={sourceFromUrl} />}

        <div className="switch">
          Already have an account? <Link href="/login">Sign in</Link>
        </div>
      </div>
      <div style={{ marginTop: 18, fontSize: 12, color: "var(--muted)", textAlign: "center" }}>
        © {new Date().getFullYear()} Eydia.ai
      </div>
    </div>
  );
}

/* ── Mobile + WhatsApp OTP (primary) ─────────────────────────────────────── */
function MobileSignup({ onDone, source }: { onDone: () => void; source: () => "HOME" | "GBP" | "WHATSAPP" }) {
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("+91 ");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null); setNotice(null); setLoading(true);
    try {
      const res = await api.requestOtp({ phone, register: true });
      setStep("code");
      setNotice(res?.dev_code ? `Dev code: ${res.dev_code}` : "We sent a 6-digit code to your WhatsApp.");
    } catch (err) {
      setError((err as ApiError).message ?? "Could not send the code. Check the number and try again.");
    } finally { setLoading(false); }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setError(null); setLoading(true);
    try {
      const data = await api.verifyOtp({ phone, code, register: true, source: source() });
      saveToken(data.token);
      onDone();
    } catch (err) {
      setError((err as ApiError).message ?? "That code is invalid or expired.");
    } finally { setLoading(false); }
  }

  return (
    <>
      {error && <div className="error">{error}</div>}
      {notice && <div className="panel" style={{ background: "#e7f7ef", borderColor: "#b6e6cd", color: "#0a7d47", padding: "10px 14px", fontSize: 14 }}>{notice}</div>}

      {step === "phone" ? (
        <form onSubmit={sendCode}>
          <div className="field">
            <label>Mobile number</label>
            <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} required placeholder="+91 98765 43210" autoComplete="tel" />
          </div>
          <p className="muted" style={{ fontSize: 12.5, marginTop: -4, marginBottom: 12 }}>
            We&apos;ll send a one-time code to this number on WhatsApp. You can add your
            company name &amp; email later from your profile.
          </p>
          <button className="btn" disabled={loading}>{loading ? "Sending…" : "Send code on WhatsApp"}</button>
        </form>
      ) : (
        <form onSubmit={verify}>
          <div style={{ textAlign: "center", fontSize: 13, color: "var(--muted)", marginBottom: 12 }}>
            Code sent on WhatsApp to <strong style={{ color: "var(--text)" }}>{phone}</strong>
          </div>
          <div className="field">
            <label>Enter the 6-digit code</label>
            <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} required inputMode="numeric" maxLength={6}
              placeholder="______" autoFocus style={{ letterSpacing: 6, textAlign: "center", fontSize: 18 }} />
          </div>
          <button className="btn" disabled={loading || code.length !== 6}>{loading ? "Verifying…" : "Verify & create workspace"}</button>
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 12, fontSize: 13 }}>
            <button type="button" onClick={() => { setStep("phone"); setCode(""); setError(null); setNotice(null); }}
              style={{ background: "none", border: "none", color: "var(--accent-dark)", cursor: "pointer", padding: 0 }}>← Change number</button>
            <button type="button" onClick={(e) => sendCode(e as unknown as React.FormEvent)} disabled={loading}
              style={{ background: "none", border: "none", color: "var(--accent-dark)", cursor: "pointer", padding: 0 }}>Resend code</button>
          </div>
        </form>
      )}
    </>
  );
}

/* ── Email + password (alternative) ──────────────────────────────────────── */
function EmailSignup({ onDone, source }: { onDone: () => void; source: () => "HOME" | "GBP" | "WHATSAPP" }) {
  const [form, setForm] = useState({ name: "", company_name: "", email: "", phone: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const set = <K extends keyof typeof form>(k: K, v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null); setLoading(true);
    try {
      const data = await api.register({
        company_name: form.company_name.trim() || form.name.trim(),
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        password_confirmation: form.password,
        phone: form.phone.trim() || undefined,
        source: source(),
      });
      saveToken(data.token);
      onDone();
    } catch (err) {
      const ae = err as ApiError;
      setError(ae.errors ? Object.values(ae.errors).flat().join(" ") : (ae.message ?? "Could not create your account."));
    } finally { setLoading(false); }
  }

  return (
    <>
      {error && <div className="error">{error}</div>}
      <form onSubmit={submit}>
        <div className="field">
          <label>Your name</label>
          <input value={form.name} onChange={(e) => set("name", e.target.value)} required placeholder="e.g. Rahul Sharma" autoComplete="name" />
        </div>
        <div className="field">
          <label>Business name</label>
          <input value={form.company_name} onChange={(e) => set("company_name", e.target.value)} placeholder="e.g. Sharma Sweets (optional)" />
        </div>
        <div className="field">
          <label>Email</label>
          <input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} required placeholder="you@business.com" autoComplete="email" />
        </div>
        <div className="field">
          <label>Mobile number <span className="muted">(optional)</span></label>
          <input type="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} placeholder="+91 98765 43210" autoComplete="tel" />
        </div>
        <div className="field">
          <label>Password</label>
          <input type="password" value={form.password} onChange={(e) => set("password", e.target.value)} required placeholder="Create a password" autoComplete="new-password" />
          <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>At least 8 characters, with upper &amp; lower case letters and a number.</p>
        </div>
        <button className="btn" disabled={loading}>{loading ? "Creating…" : "Create account"}</button>
      </form>
    </>
  );
}
