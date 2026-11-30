"use client";

import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import {
  api, ApiError, ChatbotItem, ChatbotDetail, ChatbotRuleItem, WaNumber, TemplateItem, LeadFlowStatus, LeadPlaybook,
} from "@/lib/api";
import { getToken } from "@/lib/auth";
import { PageHeader } from "@/components/PageHeader";

const MATCH_TYPES = [
  { value: "contains", label: "Contains" },
  { value: "exact", label: "Exact match" },
  { value: "starts_with", label: "Starts with" },
  { value: "regex", label: "Regex" },
];

type View = "list" | "editor";

/** Readable error text — prefers the specific field message(s) over Laravel's
 *  generic "The given data was invalid." so plan-limit reasons actually show. */
function errMsg(err: unknown): string {
  const e = err as ApiError;
  if (e?.errors) {
    const flat = Object.values(e.errors).flat().filter(Boolean) as string[];
    if (flat.length) return flat.join(" ");
  }
  return e?.message || "Something went wrong. Please try again.";
}

const EMPTY_RULE = {
  keyword: "",
  match_type: "contains",
  response_text: "",
  response_type: "text",
  template_name: "",
  media_url: "",
  priority: 100,
  is_active: true,
};

export default function ChatbotPage() {
  const [view, setView] = useState<View>("list");
  const [bots, setBots] = useState<ChatbotItem[]>([]);
  const [numbers, setNumbers] = useState<WaNumber[]>([]);
  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Ready-made GBP lead-automation flow
  const [leadFlow, setLeadFlow] = useState<LeadFlowStatus | null>(null);
  const [flowBusy, setFlowBusy] = useState(false);

  // Create
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ name: "", phone_number_id: "", welcome_message: "", fallback_message: "" });
  const [submitting, setSubmitting] = useState(false);

  // Editor
  const [bot, setBot] = useState<ChatbotDetail | null>(null);
  const [ruleForm, setRuleForm] = useState({ ...EMPTY_RULE });
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [savingRule, setSavingRule] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);

  async function uploadRuleMedia(file: File) {
    const token = getToken();
    if (!token) return;
    setUploadingMedia(true);
    setError(null);
    try {
      const { url } = await api.chatbot.uploadMedia(token, file);
      setRuleForm((f) => ({ ...f, media_url: url }));
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setUploadingMedia(false);
    }
  }

  // AI settings (per bot)
  const [ai, setAi] = useState({ enabled: false, instructions: "", website: false });
  const [aiSaving, setAiSaving] = useState(false);

  // Follow-up settings (per bot)
  const [followup, setFollowup] = useState({ enabled: false, message: "" });
  const [followupSaving, setFollowupSaving] = useState(false);

  useEffect(() => {
    if (bot) {
      setAi({ enabled: !!bot.ai_enabled, instructions: bot.ai_instructions ?? "", website: !!bot.website_builder });
      setFollowup({ enabled: !!bot.followup_enabled, message: bot.followup_message ?? "" });
    }
  }, [bot]);

  async function saveAi() {
    const token = getToken();
    if (!token || !bot) return;
    setAiSaving(true);
    setError(null);
    try {
      const res = await api.chatbot.update(token, bot.id, { ai_enabled: ai.enabled, ai_instructions: ai.instructions || null, website_builder: ai.website });
      setBot((b) => (b ? { ...b, ai_enabled: res.chatbot.ai_enabled, ai_instructions: res.chatbot.ai_instructions, website_builder: res.chatbot.website_builder } : b));
      flash("AI settings saved.");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setAiSaving(false);
    }
  }

  async function saveFollowup() {
    const token = getToken();
    if (!token || !bot) return;
    setFollowupSaving(true);
    setError(null);
    try {
      const res = await api.chatbot.update(token, bot.id, { followup_enabled: followup.enabled, followup_message: followup.message || null });
      setBot((b) => (b ? { ...b, followup_enabled: res.chatbot.followup_enabled, followup_message: res.chatbot.followup_message } : b));
      flash("Follow-up settings saved.");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setFollowupSaving(false);
    }
  }

  const loadBots = useCallback(async () => {
    const token = getToken();
    if (!token) return;
    setLoading(true);
    try {
      const [botsRes, numsRes, tplRes] = await Promise.all([
        api.chatbot.list(token),
        api.whatsapp.numbers(token).catch(() => ({ numbers: [] as WaNumber[] })),
        api.templates.list(token, { status: "APPROVED" }).catch(() => ({ templates: [] as TemplateItem[] })),
      ]);
      setBots(botsRes.chatbots);
      setNumbers(numsRes.numbers);
      setTemplates(tplRes.templates);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadLeadFlow = useCallback(async () => {
    const token = getToken();
    if (!token) return;
    try { setLeadFlow(await api.chatbot.leadFlow(token)); } catch { /* non-blocking */ }
  }, []);

  useEffect(() => { loadBots(); loadLeadFlow(); }, [loadBots, loadLeadFlow]);

  function flash(msg: string) {
    setNotice(msg);
    setTimeout(() => setNotice(null), 4000);
  }

  async function installLeadFlow() {
    const token = getToken();
    if (!token) return;
    setFlowBusy(true);
    setError(null);
    try {
      const res = await api.chatbot.installLeadFlow(token);
      flash(res.message);
      await Promise.all([loadBots(), loadLeadFlow()]);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setFlowBusy(false);
    }
  }

  async function createBot(e: React.FormEvent) {
    e.preventDefault();
    const token = getToken();
    if (!token) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.chatbot.create(token, {
        name: form.name,
        phone_number_id: form.phone_number_id || null,
        welcome_message: form.welcome_message || null,
        fallback_message: form.fallback_message || null,
      });
      setShowCreate(false);
      setForm({ name: "", phone_number_id: "", welcome_message: "", fallback_message: "" });
      await loadBots();
      openEditor(res.chatbot.id);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function openEditor(id: string) {
    const token = getToken();
    if (!token) return;
    setError(null);
    try {
      const res = await api.chatbot.get(token, id);
      setBot(res.chatbot);
      setView("editor");
      resetRuleForm();
    } catch (err) {
      setError(errMsg(err));
    }
  }

  async function toggleBot(id: string) {
    const token = getToken();
    if (!token) return;
    try {
      await api.chatbot.toggle(token, id);
      await loadBots();
      if (bot?.id === id) await openEditor(id);
    } catch (err) {
      setError(errMsg(err));
    }
  }

  async function removeBot(id: string) {
    const token = getToken();
    if (!token) return;
    if (!confirm("Delete this chatbot and all its rules?")) return;
    try {
      await api.chatbot.remove(token, id);
      flash("Chatbot deleted.");
      if (bot?.id === id) { setView("list"); setBot(null); }
      await loadBots();
    } catch (err) {
      setError(errMsg(err));
    }
  }

  function resetRuleForm() {
    setRuleForm({ ...EMPTY_RULE });
    setEditingRuleId(null);
  }

  function editRule(rule: ChatbotRuleItem) {
    setEditingRuleId(rule.id);
    setRuleForm({
      keyword: rule.keyword,
      match_type: rule.match_type,
      response_text: rule.response_text ?? "",
      response_type: rule.response_type,
      template_name: rule.template_name ?? "",
      media_url: rule.media_url ?? "",
      priority: rule.priority,
      is_active: rule.is_active,
    });
  }

  async function saveRule(e: React.FormEvent) {
    e.preventDefault();
    const token = getToken();
    if (!token || !bot) return;
    setSavingRule(true);
    setError(null);
    const isMedia = ["image", "video", "document"].includes(ruleForm.response_type);
    if (isMedia && !ruleForm.media_url) {
      setError("Please upload a file or paste a media URL for this media reply.");
      setSavingRule(false);
      return;
    }
    const payload = {
      keyword: ruleForm.keyword,
      match_type: ruleForm.match_type,
      // response_text is the reply text (text type) OR the caption (media types)
      response_text: (ruleForm.response_type === "text" || isMedia) ? ruleForm.response_text || null : null,
      response_type: ruleForm.response_type,
      template_name: ruleForm.response_type === "template" ? ruleForm.template_name || null : null,
      media_url: isMedia ? ruleForm.media_url || null : null,
      priority: Number(ruleForm.priority) || 100,
      is_active: ruleForm.is_active,
    };
    try {
      if (editingRuleId) {
        await api.chatbot.updateRule(token, bot.id, editingRuleId, payload);
      } else {
        await api.chatbot.addRule(token, bot.id, payload);
      }
      await openEditor(bot.id);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setSavingRule(false);
    }
  }

  async function deleteRule(ruleId: string) {
    const token = getToken();
    if (!token || !bot) return;
    if (!confirm("Delete this rule?")) return;
    try {
      await api.chatbot.deleteRule(token, bot.id, ruleId);
      await openEditor(bot.id);
    } catch (err) {
      setError(errMsg(err));
    }
  }

  // Freemium: the chatbot list is free to explore; creating one is gated
  // server-side and prompts an upgrade via the global UpgradeModal.

  // ---------- List view ----------
  if (view === "list") {
    return (
      <div>
        <PageHeader
          title="Chatbot"
          subtitle="Keyword auto-replies — answer common questions instantly, 24/7."
          action={<button className="btn" onClick={() => setShowCreate(true)}>New chatbot</button>}
        />

        {error && <div className="error">{error}</div>}
        {notice && <div className="panel" style={{ background: "#e7f7ef", color: "#0a7d47", marginBottom: 16 }}>{notice}</div>}

        {leadFlow?.available && <LeadFlowCard flow={leadFlow} busy={flowBusy} onInstall={installLeadFlow} />}
        {leadFlow?.available && leadFlow.playbook && <LeadPlaybookCard playbook={leadFlow.playbook} />}

        {loading ? (
          <div className="loading-block"><span className="spinner" /><span>Loading…</span></div>
        ) : bots.length === 0 ? (
          <div className="panel" style={{ textAlign: "center", padding: 40 }}>
            <div style={{ fontSize: 40 }}>🤖</div>
            <h3 style={{ margin: "12px 0 4px" }}>No chatbots yet</h3>
            <p className="muted" style={{ marginBottom: 16 }}>Create a chatbot to auto-reply to incoming messages by keyword.</p>
            <button className="btn" onClick={() => setShowCreate(true)}>Create your first chatbot</button>
          </div>
        ) : (
          <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 14 }}>
            {bots.map((b) => (
              <div key={b.id} className="panel" style={{ cursor: "pointer" }} onClick={() => openEditor(b.id)}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                  <h3 style={{ margin: 0 }}>{b.name}</h3>
                  <span style={{
                    background: b.is_active ? "#e7f7ef" : "#eef1f2",
                    color: b.is_active ? "#0a7d47" : "#667781",
                    padding: "2px 9px", borderRadius: 999, fontSize: 12, fontWeight: 600,
                  }}>
                    {b.is_active ? "Active" : "Off"}
                  </span>
                </div>
                <p className="muted" style={{ margin: "8px 0 0", fontSize: 13 }}>
                  {b.rules_count ?? 0} rule{(b.rules_count ?? 0) === 1 ? "" : "s"}
                  {b.phone_number ? ` · ${b.phone_number.display_phone_number}` : " · no number"}
                </p>
                <div style={{ display: "flex", gap: 8, marginTop: 12 }} onClick={(e) => e.stopPropagation()}>
                  <button className="btn-mini" onClick={() => toggleBot(b.id)}>{b.is_active ? "Turn off" : "Turn on"}</button>
                  <button className="btn-mini" onClick={() => openEditor(b.id)}>Edit</button>
                  <button className="btn-mini" style={{ color: "#c53030" }} onClick={() => removeBot(b.id)}>Delete</button>
                </div>
              </div>
            ))}
          </div>
        )}

        {showCreate && (
          <div className="msg-info-overlay" onClick={() => setShowCreate(false)}>
            <div className="msg-info-panel" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
              <h2 style={{ marginTop: 0 }}>New chatbot</h2>
              <form onSubmit={createBot}>
                <div className="field">
                  <label>Name</label>
                  <input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required placeholder="Support bot" />
                </div>
                <div className="field">
                  <label>WhatsApp number</label>
                  <select value={form.phone_number_id} onChange={(e) => setForm((f) => ({ ...f, phone_number_id: e.target.value }))}>
                    <option value="">— Any / not set —</option>
                    {numbers.map((n) => (
                      <option key={n.id} value={n.id}>{n.display_phone_number}{n.verified_name ? ` (${n.verified_name})` : ""}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Welcome message <span className="muted">(optional)</span></label>
                  <textarea value={form.welcome_message} onChange={(e) => setForm((f) => ({ ...f, welcome_message: e.target.value }))} rows={2} placeholder="Hi! How can we help?" />
                </div>
                <div className="field">
                  <label>Fallback message <span className="muted">(when no rule matches)</span></label>
                  <textarea value={form.fallback_message} onChange={(e) => setForm((f) => ({ ...f, fallback_message: e.target.value }))} rows={2} placeholder="Sorry, I didn't understand. An agent will reply soon." />
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                  <button className="btn" disabled={submitting}>{submitting ? "Creating…" : "Create chatbot"}</button>
                  <button type="button" className="btn-mini" onClick={() => setShowCreate(false)}>Cancel</button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ---------- Editor view ----------
  if (!bot) return null;

  return (
    <div>
      <PageHeader
        title={bot.name}
        subtitle={`${bot.rules.length} rule${bot.rules.length === 1 ? "" : "s"} · ${bot.is_active ? "Active" : "Off"}`}
        action={
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn-mini" onClick={() => toggleBot(bot.id)}>{bot.is_active ? "Turn off" : "Turn on"}</button>
            <button className="btn-mini" onClick={() => { setView("list"); setBot(null); loadBots(); }}>← Back</button>
          </div>
        }
      />

      {error && <div className="error">{error}</div>}
      {notice && <div className="panel" style={{ background: "#e7f7ef", color: "#0a7d47", marginBottom: 16 }}>{notice}</div>}

      {/* AI assistant */}
      <div className="panel" style={{ marginBottom: 16, borderLeft: "3px solid var(--accent)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div>
            <h3 style={{ margin: 0 }}>🤖 AI Assistant <span className="muted" style={{ fontSize: 12, fontWeight: 400 }}>(answers when no keyword rule matches)</span></h3>
            <p className="muted" style={{ fontSize: 13, margin: "4px 0 0" }}>Let AI reply to customers using your business info below — in the customer&apos;s own language.</p>
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" }}>
            <input type="checkbox" checked={ai.enabled} onChange={(e) => setAi((a) => ({ ...a, enabled: e.target.checked }))} />
            AI answers {ai.enabled ? "ON" : "OFF"}
          </label>
        </div>
        <div className="field" style={{ marginTop: 12, marginBottom: 0 }}>
          <label>Business info &amp; instructions <span className="muted">(what the AI should know & how to answer)</span></label>
          <textarea
            value={ai.instructions}
            onChange={(e) => setAi((a) => ({ ...a, instructions: e.target.value }))}
            rows={6}
            placeholder={"e.g.\nWe are Eydia.ai Store, open Mon–Sat 10am–8pm.\nWe sell mobile accessories; delivery across India in 3–5 days.\nReturns accepted within 7 days.\nFor prices, ask the customer which product they mean.\nIf someone wants to place an order, collect name, address and product."}
            style={{ width: "100%", padding: "10px 12px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 14, fontFamily: "inherit", resize: "vertical" }}
          />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
            <span className="muted" style={{ fontSize: 12 }}>{ai.instructions.length.toLocaleString()} characters · unlimited · Needs an AI API key (Gemini or Claude) configured on the server.</span>
            <button className="btn" style={{ width: "auto", padding: "9px 18px" }} disabled={aiSaving} onClick={saveAi}>{aiSaving ? "Saving…" : "Save AI settings"}</button>
          </div>
        </div>
        {/* Free instant-website builder */}
        <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px dashed var(--border)" }}>
          <label style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer" }}>
            <input type="checkbox" checked={ai.website} onChange={(e) => setAi((a) => ({ ...a, website: e.target.checked }))} style={{ width: "auto", marginTop: 3 }} />
            <span>
              <span style={{ fontWeight: 700, fontSize: 14 }}>🌐 Free instant-website builder {ai.website ? "ON" : "OFF"}</span>
              <span className="muted" style={{ display: "block", fontSize: 12.5, marginTop: 2 }}>
                When a new person chats this number, the bot offers a free website, asks their business name, then builds &amp; sends a live link. (Uses AI — needs an AI key. Save AI settings to apply.)
              </span>
            </span>
          </label>
        </div>
      </div>

      {/* Auto follow-ups */}
      <div className="panel" style={{ marginBottom: 16, borderLeft: "3px solid #e8622d" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div>
            <h3 style={{ margin: 0 }}>🔔 Auto Follow-up <span className="muted" style={{ fontSize: 12, fontWeight: 400 }}>(nudge quiet customers)</span></h3>
            <p className="muted" style={{ fontSize: 13, margin: "4px 0 0" }}>Agar customer reply na kare, to 24 ghante mein <b>2 baar</b> auto message jaata hai — <b>6 ghante</b> aur <b>12 ghante</b> par. Customer ke reply karte hi ruk jaata hai.</p>
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" }}>
            <input type="checkbox" checked={followup.enabled} onChange={(e) => setFollowup((f) => ({ ...f, enabled: e.target.checked }))} />
            Follow-up {followup.enabled ? "ON" : "OFF"}
          </label>
        </div>
        <div className="field" style={{ marginTop: 12, marginBottom: 0 }}>
          <label>Follow-up message</label>
          <textarea
            value={followup.message}
            onChange={(e) => setFollowup((f) => ({ ...f, message: e.target.value }))}
            rows={2}
            maxLength={1000}
            placeholder={"Hi! Aap aage process karna chahte hain? Koi sawaal ho to bataiye, hum madad ke liye yahin hain."}
            style={{ width: "100%", padding: "10px 12px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 14, fontFamily: "inherit", resize: "vertical" }}
          />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
            <span className="muted" style={{ fontSize: 12 }}>Khaali chhodne par ek default message chala jaata hai. 24h window ke andar hi bhejta hai.</span>
            <button className="btn" style={{ width: "auto", padding: "9px 18px" }} disabled={followupSaving} onClick={saveFollowup}>{followupSaving ? "Saving…" : "Save follow-up"}</button>
          </div>
        </div>
      </div>

      <div className="grid" style={{ gridTemplateColumns: "1fr 360px", gap: 16, alignItems: "start" }}>
        {/* Rules list */}
        <div className="panel">
          <h3 style={{ marginTop: 0 }}>Rules <span className="muted" style={{ fontSize: 13, fontWeight: 400 }}>(checked in priority order)</span></h3>
          {bot.rules.length === 0 ? (
            <p className="muted">No rules yet. Add one on the right →</p>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ textAlign: "left", fontSize: 12, color: "#667781", borderBottom: "1px solid #eef1f2" }}>
                  <th style={{ padding: "6px 4px" }}>Pri</th>
                  <th style={{ padding: "6px 4px" }}>Keyword</th>
                  <th style={{ padding: "6px 4px" }}>Match</th>
                  <th style={{ padding: "6px 4px" }}>Response</th>
                  <th style={{ padding: "6px 4px" }}></th>
                </tr>
              </thead>
              <tbody>
                {[...bot.rules].sort((a, b) => a.priority - b.priority).map((r) => (
                  <tr key={r.id} style={{ borderBottom: "1px solid #f6f7f8", opacity: r.is_active ? 1 : 0.5 }}>
                    <td style={{ padding: "8px 4px", fontVariantNumeric: "tabular-nums" }}>{r.priority}</td>
                    <td style={{ padding: "8px 4px", fontWeight: 600 }}>{r.keyword}</td>
                    <td style={{ padding: "8px 4px", fontSize: 12, color: "#667781" }}>{r.match_type}</td>
                    <td style={{ padding: "8px 4px", fontSize: 13, maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {r.response_type === "template" ? `📋 ${r.template_name}`
                        : r.response_type === "image" ? `🖼️ Image${r.response_text ? ` · ${r.response_text}` : ""}`
                        : r.response_type === "video" ? `🎬 Video${r.response_text ? ` · ${r.response_text}` : ""}`
                        : r.response_type === "document" ? `📎 Document${r.response_text ? ` · ${r.response_text}` : ""}`
                        : r.response_text}
                    </td>
                    <td style={{ padding: "8px 4px", whiteSpace: "nowrap" }}>
                      <button className="btn-mini" onClick={() => editRule(r)}>Edit</button>{" "}
                      <button className="btn-mini" style={{ color: "#c53030" }} onClick={() => deleteRule(r.id)}>✕</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Add/edit rule form */}
        <div className="panel">
          <h3 style={{ marginTop: 0 }}>{editingRuleId ? "Edit rule" : "Add rule"}</h3>
          <form onSubmit={saveRule}>
            <div className="field">
              <label>Keyword / phrase</label>
              <input value={ruleForm.keyword} onChange={(e) => setRuleForm((f) => ({ ...f, keyword: e.target.value }))} required placeholder="price, hours, help…" />
            </div>
            <div className="field">
              <label>Match type</label>
              <select value={ruleForm.match_type} onChange={(e) => setRuleForm((f) => ({ ...f, match_type: e.target.value }))}>
                {MATCH_TYPES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Response type</label>
              <select value={ruleForm.response_type} onChange={(e) => setRuleForm((f) => ({ ...f, response_type: e.target.value }))}>
                <option value="text">Text reply</option>
                <option value="image">🖼️ Image</option>
                <option value="video">🎬 Video</option>
                <option value="document">📎 Document (PDF etc.)</option>
                <option value="template">Template</option>
              </select>
            </div>
            {ruleForm.response_type === "text" ? (
              <div className="field">
                <label>Reply text</label>
                <textarea value={ruleForm.response_text} onChange={(e) => setRuleForm((f) => ({ ...f, response_text: e.target.value }))} rows={3} placeholder="Our prices start at…" />
                <span className="muted" style={{ fontSize: 12 }}>Tip: paste a website link here (e.g. https://eydia.in) — WhatsApp makes it clickable.</span>
              </div>
            ) : ["image", "video", "document"].includes(ruleForm.response_type) ? (
              <>
                <div className="field">
                  <label>{ruleForm.response_type === "image" ? "Image" : ruleForm.response_type === "video" ? "Video" : "Document"} to send</label>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <label className="btn-mini" style={{ cursor: "pointer" }}>
                      {uploadingMedia ? "Uploading…" : "⬆ Upload file"}
                      <input
                        type="file"
                        style={{ display: "none" }}
                        accept={ruleForm.response_type === "image" ? "image/*" : ruleForm.response_type === "video" ? "video/mp4,video/3gpp" : ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx"}
                        disabled={uploadingMedia}
                        onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadRuleMedia(f); e.target.value = ""; }}
                      />
                    </label>
                    <span className="muted" style={{ fontSize: 12 }}>or paste a public URL →</span>
                  </div>
                  <input
                    style={{ marginTop: 8 }}
                    value={ruleForm.media_url}
                    onChange={(e) => setRuleForm((f) => ({ ...f, media_url: e.target.value }))}
                    placeholder="https://example.com/photo.jpg"
                  />
                  {ruleForm.media_url && (
                    ruleForm.response_type === "image"
                      ? <img src={ruleForm.media_url} alt="" style={{ marginTop: 8, maxHeight: 120, borderRadius: 8, border: "1px solid var(--border)" }} />
                      : <div className="muted" style={{ fontSize: 12, marginTop: 6, wordBreak: "break-all" }}>✓ {ruleForm.media_url}</div>
                  )}
                  <span className="muted" style={{ fontSize: 12, marginTop: 4, display: "block" }}>Max 16 MB. The customer receives the file when the keyword matches.</span>
                </div>
                <div className="field">
                  <label>Caption <span className="muted">(optional — text shown with the {ruleForm.response_type})</span></label>
                  <textarea value={ruleForm.response_text} onChange={(e) => setRuleForm((f) => ({ ...f, response_text: e.target.value }))} rows={2} placeholder="Here's our catalogue! Visit https://eydia.in to order." />
                </div>
              </>
            ) : (
              <div className="field">
                <label>Template</label>
                {templates.length > 0 ? (
                  <select value={ruleForm.template_name} onChange={(e) => setRuleForm((f) => ({ ...f, template_name: e.target.value }))}>
                    <option value="">— Select a template —</option>
                    {!templates.some((t) => t.name === ruleForm.template_name) && ruleForm.template_name && (
                      <option value={ruleForm.template_name}>{ruleForm.template_name} (manual)</option>
                    )}
                    {templates.map((t) => (
                      <option key={t.id} value={t.name}>{t.name} · {t.language}{t.category ? ` · ${t.category.toLowerCase()}` : ""}</option>
                    ))}
                  </select>
                ) : (
                  <input value={ruleForm.template_name} onChange={(e) => setRuleForm((f) => ({ ...f, template_name: e.target.value }))} placeholder="No approved templates — type a name" />
                )}
                <span className="muted" style={{ fontSize: 12 }}>
                  {templates.length > 0 ? `${templates.length} approved template${templates.length === 1 ? "" : "s"}` : "Only approved templates can be sent."}
                </span>
              </div>
            )}
            <div className="field">
              <label>Priority <span className="muted">(lower = checked first)</span></label>
              <input type="number" value={ruleForm.priority} onChange={(e) => setRuleForm((f) => ({ ...f, priority: Number(e.target.value) }))} min={0} />
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
              <input type="checkbox" checked={ruleForm.is_active} onChange={(e) => setRuleForm((f) => ({ ...f, is_active: e.target.checked }))} />
              <span>Rule active</span>
            </label>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn" disabled={savingRule}>{savingRule ? "Saving…" : editingRuleId ? "Update rule" : "Add rule"}</button>
              {editingRuleId && <button type="button" className="btn-mini" onClick={resetRuleForm}>Cancel</button>}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

/* One-click "GBP Lead Automation" WhatsApp funnel (from the Eydia lead-flow doc). */
function LeadFlowCard({ flow, busy, onInstall }: { flow: LeadFlowStatus | null; busy: boolean; onInstall: () => void }) {
  const steps = flow?.steps ?? [];
  const installed = flow?.installed;
  return (
    <div className="panel" style={{ marginBottom: 16, borderLeft: "4px solid var(--accent)", background: "linear-gradient(120deg, color-mix(in srgb, var(--accent) 7%, var(--card)), var(--card) 60%)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <div style={{ display: "flex", gap: 12 }}>
          <div style={{ fontSize: 26, lineHeight: 1 }}>⚡</div>
          <div>
            <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
              GBP Lead Automation
              {installed && <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 9px", borderRadius: 999, background: flow?.active ? "#e7f7ef" : "#eef1f2", color: flow?.active ? "#0a7d47" : "#667781" }}>{flow?.active ? "Active" : "Installed"}</span>}
            </h3>
            <p className="muted" style={{ margin: "4px 0 0", fontSize: 13, maxWidth: 560 }}>
              A ready-made WhatsApp funnel: greets every lead, offers a free Google Business Profile check with tappable buttons, books a demo or sends details, and tags each lead in your CRM — hands off to a human on request.
            </p>
          </div>
        </div>
        <button className="btn" disabled={busy} onClick={onInstall} style={{ whiteSpace: "nowrap" }}>
          {busy ? "Installing…" : installed ? "Reinstall / Reset flow" : "⚡ Install flow"}
        </button>
      </div>
      {steps.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 8, marginTop: 14 }}>
          {steps.map((s, i) => (
            <div key={i} style={{ display: "flex", gap: 10, padding: "10px 12px", border: "1px solid var(--border)", borderRadius: 10, background: "var(--card)" }}>
              <span style={{ width: 22, height: 22, flexShrink: 0, borderRadius: "50%", background: "var(--accent)", color: "#fff", fontSize: 11, fontWeight: 700, display: "grid", placeItems: "center" }}>{i + 1}</span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700 }}>{s.trigger}</div>
                <div className="muted" style={{ fontSize: 12 }}>{s.action}</div>
              </div>
            </div>
          ))}
        </div>
      )}
      {installed && (
        <p className="muted" style={{ fontSize: 11.5, marginTop: 10 }}>
          Tip: edit the booking link, pricing and messages anytime by opening the “GBP Lead Automation” chatbot below. Reinstalling resets it to the default flow.
        </p>
      )}
    </div>
  );
}

/** Section wrapper: a collapsible block inside the playbook card. */
function PlaybookSection({ icon, title, subtitle, children, open = false }: {
  icon: string; title: string; subtitle?: string; children: ReactNode; open?: boolean;
}) {
  return (
    <details open={open} style={{ border: "1px solid var(--border)", borderRadius: 12, background: "var(--card)", marginTop: 10 }}>
      <summary style={{ cursor: "pointer", listStyle: "none", padding: "12px 14px", display: "flex", alignItems: "center", gap: 10, fontWeight: 700 }}>
        <span style={{ fontSize: 18 }}>{icon}</span>
        <span>{title}</span>
        {subtitle && <span className="muted" style={{ fontWeight: 500, fontSize: 12 }}>· {subtitle}</span>}
        <span className="muted" style={{ marginLeft: "auto", fontSize: 12 }}>▾</span>
      </summary>
      <div style={{ padding: "0 14px 14px" }}>{children}</div>
    </details>
  );
}

const PB_TH: CSSProperties = { textAlign: "left", padding: "7px 10px", fontSize: 11, textTransform: "uppercase", letterSpacing: 0.4, color: "var(--muted, #667781)", borderBottom: "1px solid var(--border)", whiteSpace: "nowrap" };
const PB_TD: CSSProperties = { padding: "8px 10px", fontSize: 12.5, borderBottom: "1px solid var(--border)", verticalAlign: "top" };

/** The full lead playbook (marketing doc §4–§8) — gated to the lead-flow account. */
function LeadPlaybookCard({ playbook }: { playbook: LeadPlaybook }) {
  return (
    <div className="panel" style={{ marginBottom: 16, borderLeft: "4px solid var(--brand-grad-end, #ad17e6)" }}>
      <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
        <div style={{ fontSize: 24, lineHeight: 1 }}>📘</div>
        <div>
          <h3 style={{ margin: 0 }}>Lead Playbook</h3>
          <p className="muted" style={{ margin: "4px 0 0", fontSize: 13, maxWidth: 620 }}>
            Every scenario, the CRM pipeline &amp; follow-up cadence, how to present it in marketing, ad creatives and the competitive landscape — the full strategy behind the automation above.
          </p>
        </div>
      </div>

      {/* §4 — Lead management scenarios */}
      <PlaybookSection icon="🧭" title="Lead scenarios" subtitle={`${playbook.scenarios.length} branches`} open>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 640 }}>
            <thead><tr>
              <th style={PB_TH}>Scenario</th><th style={PB_TH}>Trigger</th><th style={PB_TH}>Automated response</th><th style={PB_TH}>CRM tag</th>
            </tr></thead>
            <tbody>
              {playbook.scenarios.map((s, i) => (
                <tr key={i}>
                  <td style={{ ...PB_TD, fontWeight: 600, whiteSpace: "nowrap" }}>
                    {s.scenario}
                    <span title={s.auto ? "Automated" : "Manual / human"} style={{ marginLeft: 6, fontSize: 10 }}>{s.auto ? "🤖" : "🧑"}</span>
                  </td>
                  <td style={{ ...PB_TD, color: "var(--muted, #667781)" }}>{s.trigger}</td>
                  <td style={PB_TD}>{s.response}</td>
                  <td style={PB_TD}><span style={{ fontSize: 11.5, fontWeight: 700, padding: "2px 8px", borderRadius: 999, background: "color-mix(in srgb, var(--accent) 12%, transparent)", color: "var(--accent)", whiteSpace: "nowrap" }}>{s.tag}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted" style={{ fontSize: 11, marginTop: 8 }}>🤖 handled automatically by the WhatsApp funnel · 🧑 flagged for a human on your team</p>
      </PlaybookSection>

      {/* §5 — CRM pipeline & cadence */}
      <PlaybookSection icon="📈" title="CRM pipeline & follow-up cadence">
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", marginBottom: 12 }}>
          {playbook.pipeline.map((p, i) => (
            <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 700, padding: "4px 10px", borderRadius: 999, border: "1px solid var(--border)", background: "var(--card)" }}>{p}</span>
              {i < playbook.pipeline.length - 1 && <span className="muted">→</span>}
            </span>
          ))}
        </div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 560 }}>
            <thead><tr><th style={PB_TH}>Stage</th><th style={PB_TH}>Follow-up timing</th><th style={PB_TH}>Channel</th></tr></thead>
            <tbody>
              {playbook.cadence.map((c, i) => (
                <tr key={i}>
                  <td style={{ ...PB_TD, fontWeight: 600, whiteSpace: "nowrap" }}>{c.stage}</td>
                  <td style={PB_TD}>{c.timing}</td>
                  <td style={{ ...PB_TD, whiteSpace: "nowrap" }}>{c.channel}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>Remarketing triggers (feed ads back into WhatsApp)</div>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {playbook.remarketing.map((r, i) => <li key={i} style={{ fontSize: 12.5, marginBottom: 4 }}>{r}</li>)}
          </ul>
        </div>
      </PlaybookSection>

      {/* §6 — Marketing presentation */}
      <PlaybookSection icon="🎯" title="How to present it in marketing">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14 }}>
          <div>
            <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>Landing page structure</div>
            <ol style={{ margin: 0, paddingLeft: 18 }}>
              {playbook.marketing.landing.map((l, i) => <li key={i} style={{ fontSize: 12.5, marginBottom: 4 }}>{l}</li>)}
            </ol>
          </div>
          <div>
            <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>Sales / demo pitch flow</div>
            <ol style={{ margin: 0, paddingLeft: 18 }}>
              {playbook.marketing.pitch.map((p, i) => <li key={i} style={{ fontSize: 12.5, marginBottom: 4 }}>{p}</li>)}
            </ol>
          </div>
        </div>
        <p style={{ fontSize: 12.5, marginTop: 12, padding: "10px 12px", borderRadius: 10, background: "color-mix(in srgb, var(--accent) 7%, transparent)" }}>
          <strong>Trust, everywhere:</strong> {playbook.marketing.trust}
        </p>
      </PlaybookSection>

      {/* §7 — Sample ad creatives */}
      <PlaybookSection icon="📣" title="Sample ad creatives">
        <div style={{ fontSize: 12.5, fontWeight: 700, margin: "0 0 8px" }}>Meta (Facebook / Instagram) — Click to WhatsApp</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 10 }}>
          {playbook.ads.meta.map((a, i) => (
            <div key={i} style={{ border: "1px solid var(--border)", borderRadius: 10, padding: 12, background: "var(--card)" }}>
              <span style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4, color: "var(--accent)" }}>{a.angle}</span>
              <div style={{ fontSize: 13.5, fontWeight: 700, margin: "4px 0 6px" }}>{a.headline}</div>
              <div className="muted" style={{ fontSize: 12 }}>{a.text}</div>
              <div style={{ marginTop: 8, fontSize: 11, fontWeight: 700, color: "#0a7d47" }}>→ Send Message</div>
            </div>
          ))}
        </div>
        <div style={{ fontSize: 12.5, fontWeight: 700, margin: "14px 0 6px" }}>Google Search — headlines</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {playbook.ads.google.map((g, i) => (
            <span key={i} style={{ fontSize: 12, padding: "4px 10px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--card)" }}>{g}</span>
          ))}
        </div>
        <ul style={{ margin: "12px 0 0", paddingLeft: 18 }}>
          {playbook.ads.notes.map((n, i) => <li key={i} className="muted" style={{ fontSize: 12, marginBottom: 4 }}>{n}</li>)}
        </ul>
      </PlaybookSection>

      {/* §8 — Competitive landscape */}
      <PlaybookSection icon="⚔️" title="Competitive landscape">
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 680 }}>
            <thead><tr>{playbook.competitive.columns.map((c, i) => (
              <th key={i} style={{ ...PB_TH, ...(i === 1 ? { color: "var(--accent)" } : {}) }}>{c}</th>
            ))}</tr></thead>
            <tbody>
              {playbook.competitive.rows.map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => (
                    <td key={j} style={{ ...PB_TD, ...(j === 0 ? { fontWeight: 600, whiteSpace: "nowrap" } : {}), ...(j === 1 ? { background: "color-mix(in srgb, var(--accent) 6%, transparent)" } : {}) }}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>Takeaways for Eydia.ai</div>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {playbook.competitive.takeaways.map((t, i) => <li key={i} style={{ fontSize: 12.5, marginBottom: 4 }}>{t}</li>)}
          </ul>
        </div>
      </PlaybookSection>
    </div>
  );
}
