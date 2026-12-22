"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, AiMediaItem } from "@/lib/api";
import { getToken } from "@/lib/auth";
import { PageHeader } from "@/components/PageHeader";
import { TaskOverlay } from "@/components/Preloader";
import { getActiveLocationId } from "@/lib/activeLocation";
import { ActiveLocationBanner } from "@/components/ActiveLocationBanner";
import { POST_THEMES } from "@/lib/postThemes";

type Tab = "images" | "chat";
type ChatMsg = { role: "user" | "assistant"; text: string };

const CHAT_SUGGESTIONS = [
  "How do I get more Google reviews?",
  "Write a WhatsApp offer for a festive sale",
  "Ideas to follow up cold leads",
  "How to rank higher in local search?",
];

export default function AiStudioPage() {
  const [tab, setTab] = useState<Tab>("images");

  return (
    <div>
      <PageHeader
        title="AI Studio"
        subtitle="Generate marketing images and get on-demand marketing advice — powered by AI."
      />

      <ActiveLocationBanner module="AI Studio" />

      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <button className={tab === "images" ? "btn" : "btn-mini"} style={{ width: "auto", padding: "8px 16px" }} onClick={() => setTab("images")}>
          ✨ AI Images
        </button>
        <button className={tab === "chat" ? "btn" : "btn-mini"} style={{ width: "auto", padding: "8px 16px" }} onClick={() => setTab("chat")}>
          💬 Marketing Chat
        </button>
      </div>

      {tab === "images" ? <ImagesTab /> : <ChatTab />}
    </div>
  );
}

function ImagesTab() {
  const [media, setMedia] = useState<AiMediaItem[]>([]);
  const [prompt, setPrompt] = useState("");
  const [theme, setTheme] = useState("");            // post type/goal for suggestions
  const [suggesting, setSuggesting] = useState(false);
  const [suggestedCaption, setSuggestedCaption] = useState("");
  const [refImage, setRefImage] = useState<File | null>(null);
  const [refPreview, setRefPreview] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [postingId, setPostingId] = useState<string | null>(null);
  // "Post to GBP" opens a small composer (image preview + caption) instead of a
  // bare prompt — a clearer add-photo interface.
  const [postModal, setPostModal] = useState<AiMediaItem | null>(null);
  const [caption, setCaption] = useState("");
  // How to publish the generated image to Google: as an update "post", or into
  // the business "photo" gallery — now, or scheduled for a future date/time.
  const [postMode, setPostMode] = useState<"post" | "photo">("post");
  const [scheduleAt, setScheduleAt] = useState("");

  // Which actions have already been done per image (so we hide the button once an
  // image has been posted / added as a photo / scheduled). Persisted per viewer.
  const DONE_KEY = "eydia_aistudio_done";
  const [done, setDone] = useState<Record<string, string[]>>({});
  useEffect(() => {
    try {
      const raw = localStorage.getItem(DONE_KEY);
      if (raw) setDone(JSON.parse(raw));
    } catch { /* storage blocked — buttons just won't be remembered */ }
  }, []);
  function markDone(id: string, action: "post" | "photo" | "schedule") {
    setDone((prev) => {
      const cur = new Set(prev[id] ?? []);
      cur.add(action);
      const next = { ...prev, [id]: Array.from(cur) };
      try { localStorage.setItem(DONE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }
  const hasDone = (id: string, action: string) => (done[id] ?? []).includes(action);

  const activeLoc = getActiveLocationId() ?? undefined;

  // Format a Date for a <input type="datetime-local"> value (local time).
  function toLocalInput(d: Date) {
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  // Open the composer for a generated image, pre-set to the chosen action:
  // publish as a Post, add as a Photo, or schedule for later.
  function openComposer(m: AiMediaItem, mode: "post" | "photo", schedule = false) {
    if (!m.image_data) { setError("This image can't be posted."); return; }
    if (!activeLoc) { setError("Connect a Google Business Profile location first (open Google Reviews / GBP), then try again."); return; }
    setError(null);
    // Prefer the AI-suggested caption (a real post caption) over the image prompt.
    setCaption(suggestedCaption || m.prompt);
    setPostMode(mode);
    // "Schedule" opens with a sensible default time (1 hour out); the others post now.
    setScheduleAt(schedule ? toLocalInput(new Date(Date.now() + 60 * 60000)) : "");
    setPostModal(m);
  }

  // Publish (or schedule) the composed image to the active Google Business
  // Profile — either as an update post or into the photo gallery.
  async function doPost() {
    const token = getToken();
    const m = postModal;
    if (!token || !m || !m.image_data || !activeLoc) return;
    const text = caption.trim();
    if (postMode === "post" && !text) { setError("Add a caption for your post."); return; }
    const scheduled = scheduleAt ? new Date(scheduleAt).toISOString() : null;
    if (scheduled && new Date(scheduled).getTime() <= Date.now()) { setError("Pick a schedule time in the future."); return; }
    setPostingId(m.id);
    setError(null);
    setNotice(null);
    try {
      if (postMode === "photo") {
        const { photo } = await api.gbp.createPhoto(token, { location: activeLoc, image_url: m.image_data, caption: text || null, schedule_at: scheduled });
        if (scheduled) {
          setNotice(`🗓️ Photo scheduled for ${new Date(scheduled).toLocaleString()}.`);
          markDone(m.id, "schedule");
        } else {
          try { await api.gbp.publishPhoto(token, photo.id); setNotice("✅ Photo added to your Google Business Profile!"); }
          catch { setNotice("Saved to Google Reviews / GBP → Posts & Photos. Open it there and click “Publish now”."); }
          markDone(m.id, "photo");
        }
      } else {
        const { post } = await api.gbp.createPost(token, { location: activeLoc, summary: text, type: "STANDARD", image_url: m.image_data, schedule_at: scheduled });
        if (scheduled) {
          setNotice(`🗓️ Post scheduled for ${new Date(scheduled).toLocaleString()}.`);
          markDone(m.id, "schedule");
        } else {
          try { await api.gbp.publishPost(token, post.id); setNotice("✅ Posted to your Google Business Profile!"); }
          catch { setNotice("Saved to Google Reviews / GBP → Posts & Photos. Open it there and click “Publish now”."); }
          markDone(m.id, "post");
        }
      }
      setPostModal(null);
      setScheduleAt("");
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setPostingId(null);
    }
  }

  const load = useCallback(async () => {
    const token = getToken();
    if (!token) return;
    setLoading(true);
    try {
      const res = await api.aiMedia.list(token, activeLoc);
      setMedia(res.media);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setLoading(false);
    }
  }, [activeLoc]);

  useEffect(() => { load(); }, [load]);

  function pickRef(file: File | null) {
    setRefImage(file);
    setRefPreview(file ? URL.createObjectURL(file) : "");
  }

  // Ask AI to suggest a business-tailored image idea (+ caption) for the chosen
  // theme, then auto-fill the describe box so the next image matches the business.
  async function suggestForBusiness() {
    const token = getToken();
    if (!token) return;
    setSuggesting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.aiMedia.suggest(token, theme || undefined, activeLoc);
      if (res.image_prompt) setPrompt(res.image_prompt);
      setSuggestedCaption(res.caption || "");
      setNotice("✨ Suggested an idea for your business — review the description, then click Generate image.");
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSuggesting(false);
    }
  }

  async function generate(e: React.FormEvent) {
    e.preventDefault();
    const token = getToken();
    if (!token || (!prompt.trim() && !refImage)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.aiMedia.generate(token, prompt.trim() || "Recreate and enhance this image as a polished marketing visual", refImage, activeLoc);
      setMedia((m) => [res.media, ...m]);
      setPrompt("");
      pickRef(null);
      setNotice(res.source === "fallback"
        ? `Showed a placeholder (no credits charged). ${res.reason ?? "AI image generation needs a Gemini or OpenAI key — Claude/Anthropic can't make images. Add one in Settings → AI Provider."}`
        : res.source === "branded"
        ? `Made a professional branded graphic for your business.${res.credits != null ? ` ${res.credits} credits left.` : ""} For AI photo-style images, add working Gemini or OpenAI credits in Settings → AI Provider.`
        : `Image generated.${res.credits != null ? ` ${res.credits} credits left.` : ""}`);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    const token = getToken();
    if (!token) return;
    if (!confirm("Delete this image?")) return;
    try {
      await api.aiMedia.remove(token, id);
      setMedia((m) => m.filter((x) => x.id !== id));
    } catch (err) {
      setError((err as ApiError).message);
    }
  }

  return (
    <div>
      {busy && <TaskOverlay label="Generating your image…" sub="Designing a unique, colourful visual — this can take a few seconds" />}
      {suggesting && <TaskOverlay label="Thinking up an idea…" sub="AI is crafting a caption & image concept for your business" />}
      {error && <div className="error">{error}</div>}
      {notice && <div className="panel" style={{ background: "#e7f7ef", color: "#0a7d47", marginBottom: 16 }}>{notice}</div>}

      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="muted" style={{ fontSize: 12, marginBottom: 10, padding: "8px 11px", background: "#f3f6ff", borderRadius: 9, border: "1px solid #e0e6ff" }}>
          💡 Images are auto-styled as <strong>professional creatives</strong> tailored to your <strong>active business</strong> (shown above) — just describe the subject. Real AI images work out of the box (no key needed); for your own <strong>Gemini</strong>/<strong>OpenAI</strong> engine or image-to-image from a reference photo, add a key in <strong>Settings → AI Provider</strong>.
        </div>
        <form onSubmit={generate}>
          <div className="field" style={{ marginBottom: 8 }}>
            <label>Post type / goal</label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <select value={theme} onChange={(e) => setTheme(e.target.value)}
                style={{ flex: "1 1 220px", minWidth: 180, padding: "9px 12px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 14, background: "var(--card)", color: "var(--text)" }}>
                {POST_THEMES.map((t) => <option key={t.key} value={t.key}>{t.icon} {t.label}</option>)}
              </select>
              <button type="button" className="btn-mini" onClick={suggestForBusiness} disabled={suggesting}
                style={{ padding: "9px 14px", whiteSpace: "nowrap" }}>
                {suggesting ? "✨ Thinking…" : "✨ Suggest for my business"}
              </button>
            </div>
            <div className="muted" style={{ fontSize: 12, marginTop: 5 }}>Pick a goal and let AI suggest a tailored image idea + caption for your business — then Generate.</div>
          </div>
          {suggestedCaption && (
            <div className="panel" style={{ marginBottom: 10, padding: "10px 12px", background: "#f3f6ff", border: "1px solid #e0e6ff" }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "var(--accent-dark)", marginBottom: 4 }}>💬 Suggested caption (used when you post this image)</div>
              <div style={{ fontSize: 13, whiteSpace: "pre-wrap", lineHeight: 1.5 }}>{suggestedCaption}</div>
            </div>
          )}
          <div className="field" style={{ marginBottom: 8 }}>
            <label>Describe the image you want <span className="muted">(5 credits)</span></label>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={3}
              maxLength={1000}
              placeholder={"e.g. A festive Diwali sale banner for a sweet shop, warm colours, diyas and sparkles, space for text"}
              style={{ width: "100%", padding: "10px 12px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 14, fontFamily: "inherit", resize: "vertical" }}
            />
          </div>
          <div className="field" style={{ marginBottom: 10 }}>
            <label>Reference image <span className="muted">(optional — the AI sees it and builds on it)</span></label>
            {refPreview ? (
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <img src={refPreview} alt="reference" style={{ width: 92, height: 92, objectFit: "cover", borderRadius: 10, border: "1px solid var(--border)" }} />
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, maxWidth: 240, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{refImage?.name}</div>
                  <button type="button" className="btn-mini danger" style={{ marginTop: 6 }} onClick={() => pickRef(null)}>Remove</button>
                </div>
              </div>
            ) : (
              <label style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, border: "2px dashed var(--border)", borderRadius: 10, padding: "16px", cursor: "pointer", fontSize: 13, fontWeight: 600, color: "var(--muted)" }}>
                <span style={{ fontSize: 18 }}>🖼️</span> Click to upload a photo (PNG / JPG / WebP, up to 10MB)
                <input type="file" accept="image/*" hidden onChange={(e) => pickRef(e.target.files?.[0] ?? null)} />
              </label>
            )}
          </div>
          <button className="btn" style={{ width: "auto", padding: "9px 18px" }} disabled={busy || (!prompt.trim() && !refImage)}>
            {busy ? "Generating…" : refImage ? "Generate from image" : "Generate image"}
          </button>
        </form>
      </div>

      {loading ? (
        <div className="loading-block"><span className="spinner" /><span>Loading…</span></div>
      ) : media.length === 0 ? (
        <div className="panel" style={{ textAlign: "center", padding: 40 }}>
          <div style={{ fontSize: 40 }}>🖼️</div>
          <h3 style={{ margin: "12px 0 4px" }}>No images yet</h3>
          <p className="muted">Describe an image above to generate your first one.</p>
        </div>
      ) : (
        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 14 }}>
          {media.map((m) => (
            <div key={m.id} className="panel" style={{ padding: 10 }}>
              {m.image_data && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={m.image_data} alt={m.prompt} style={{ width: "100%", borderRadius: 8, display: "block", aspectRatio: "1 / 1", objectFit: "cover" }} />
              )}
              <p className="muted" style={{ fontSize: 12, margin: "8px 0 0", maxHeight: 48, overflow: "hidden" }}>{m.prompt}</p>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
                <span className="muted" style={{ fontSize: 11 }}>{m.source === "fallback" ? "placeholder" : m.source === "branded" ? "branded" : "AI"}</span>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {m.image_data && m.source !== "fallback" && (
                    <>
                      {hasDone(m.id, "post") ? (
                        <span className="btn-mini" style={{ color: "#0ea371", border: "1px solid #b6e6cd", background: "#f1fbf6", cursor: "default" }}>✓ Posted</span>
                      ) : (
                        <button className="btn-mini" style={{ color: "#fff", background: "var(--accent)", border: "none" }}
                          disabled={postingId === m.id} title="Publish this image as a Google post" onClick={() => openComposer(m, "post")}>
                          📢 Publish to Post
                        </button>
                      )}
                      {hasDone(m.id, "photo") ? (
                        <span className="btn-mini" style={{ color: "#0ea371", border: "1px solid #b6e6cd", background: "#f1fbf6", cursor: "default" }}>✓ Added to Photos</span>
                      ) : (
                        <button className="btn-mini" style={{ color: "#fff", background: "#0ea371", border: "none" }}
                          disabled={postingId === m.id} title="Add this image to your Google photo gallery" onClick={() => openComposer(m, "photo")}>
                          🖼️ Publish to Photo
                        </button>
                      )}
                      {hasDone(m.id, "schedule") ? (
                        <span className="btn-mini" style={{ color: "#7c3aed", border: "1px solid #ddd0f7", background: "#f6f2ff", cursor: "default" }}>✓ Scheduled</span>
                      ) : (
                        <button className="btn-mini" style={{ color: "#fff", background: "#7c3aed", border: "none" }}
                          disabled={postingId === m.id} title="Schedule this image to publish later" onClick={() => openComposer(m, "post", true)}>
                          🗓️ Schedule
                        </button>
                      )}
                    </>
                  )}
                  <a className="btn-mini" href={m.image_data ?? "#"} download={`ai-image-${m.id}.png`}>Download</a>
                  <button className="btn-mini" style={{ color: "#c53030" }} onClick={() => remove(m.id)}>Delete</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Post composer — image preview + caption, then publish to GBP. */}
      {postModal && (
        <div onClick={() => (postingId ? null : setPostModal(null))}
          style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.5)", zIndex: 5000, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "6vh 16px" }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: "var(--card, #fff)", borderRadius: 16, width: "min(520px,100%)", maxHeight: "88vh", overflowY: "auto", boxShadow: "0 24px 60px rgba(0,0,0,.3)" }}>
            <div style={{ padding: "15px 18px", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ fontSize: 16, fontWeight: 800 }}>📤 Add to Google Business Profile</div>
              <button className="btn-mini" disabled={!!postingId} onClick={() => setPostModal(null)}>✕</button>
            </div>
            <div style={{ padding: 18 }}>
              {postModal.image_data && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={postModal.image_data} alt="post" style={{ width: "100%", borderRadius: 12, display: "block", border: "1px solid var(--border)" }} />
              )}

              {/* Choose how to publish: as an update Post, or into the Photo gallery. */}
              <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
                <button type="button" onClick={() => setPostMode("post")} disabled={!!postingId}
                  style={{ flex: 1, padding: "9px 10px", borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: "pointer",
                    border: `1px solid ${postMode === "post" ? "var(--accent)" : "var(--border)"}`,
                    background: postMode === "post" ? "var(--accent)" : "var(--card,#fff)", color: postMode === "post" ? "#fff" : "var(--text)" }}>
                  📢 Post (update)
                </button>
                <button type="button" onClick={() => setPostMode("photo")} disabled={!!postingId}
                  style={{ flex: 1, padding: "9px 10px", borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: "pointer",
                    border: `1px solid ${postMode === "photo" ? "var(--accent)" : "var(--border)"}`,
                    background: postMode === "photo" ? "var(--accent)" : "var(--card,#fff)", color: postMode === "photo" ? "#fff" : "var(--text)" }}>
                  🖼️ Photo (gallery)
                </button>
              </div>

              <div className="field" style={{ marginTop: 14 }}>
                <label>Caption {postMode === "photo" && <span className="muted" style={{ fontWeight: 400 }}>(optional)</span>}</label>
                <textarea value={caption} onChange={(e) => setCaption(e.target.value)} rows={4} maxLength={1490}
                  placeholder={postMode === "photo" ? "Optional caption for this photo…" : "Write a caption for your Google post…"}
                  style={{ width: "100%", padding: "10px 12px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 14, fontFamily: "inherit", resize: "vertical" }} />
              </div>

              {/* Schedule for later (optional). Empty = publish now. */}
              <div className="field" style={{ marginTop: 4 }}>
                <label>🗓️ Schedule for later <span className="muted" style={{ fontWeight: 400 }}>(optional — leave empty to post now)</span></label>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <input type="datetime-local" value={scheduleAt} onChange={(e) => setScheduleAt(e.target.value)}
                    min={new Date(Date.now() + 5 * 60000).toISOString().slice(0, 16)}
                    style={{ flex: "1 1 220px", minWidth: 0, padding: "9px 12px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 14, background: "var(--card)", color: "var(--text)" }} />
                  {scheduleAt && <button type="button" className="btn-mini" disabled={!!postingId} onClick={() => setScheduleAt("")}>Clear</button>}
                </div>
              </div>

              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 10 }}>
                <button className="btn-mini" disabled={!!postingId} onClick={() => setPostModal(null)}>Cancel</button>
                <button className="btn" style={{ width: "auto", padding: "9px 18px" }} disabled={!!postingId || (postMode === "post" && !caption.trim())} onClick={doPost}>
                  {postingId ? "Working…"
                    : scheduleAt ? (postMode === "photo" ? "🗓️ Schedule photo" : "🗓️ Schedule post")
                    : (postMode === "photo" ? "🖼️ Add photo now" : "📢 Post now")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ChatTab() {
  const [msgs, setMsgs] = useState<ChatMsg[]>([
    { role: "assistant", text: "Hi! I'm your marketing assistant. Ask me anything about reviews, WhatsApp, social media, local SEO or following up leads." },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight, behavior: "smooth" });
  }, [msgs, busy]);

  async function send(text: string) {
    const token = getToken();
    if (!token || !text.trim() || busy) return;
    setError(null);
    setInput("");
    setMsgs((m) => [...m, { role: "user", text }]);
    setBusy(true);
    try {
      const res = await api.assistant.chat(token, text);
      setMsgs((m) => [...m, { role: "assistant", text: res.answer }]);
    } catch (err) {
      setError((err as ApiError).message);
      setMsgs((m) => [...m, { role: "assistant", text: "Sorry, I couldn't answer that right now." }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel" style={{ display: "flex", flexDirection: "column", height: "60vh", minHeight: 420 }}>
      {error && <div className="error">{error}</div>}
      <div ref={bodyRef} style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 10, padding: 4 }}>
        {msgs.map((m, i) => (
          <div
            key={i}
            style={{
              alignSelf: m.role === "user" ? "flex-end" : "flex-start",
              maxWidth: "80%",
              background: m.role === "user" ? "var(--accent)" : "#f1f3f4",
              color: m.role === "user" ? "white" : "inherit",
              padding: "9px 13px",
              borderRadius: 14,
              fontSize: 14,
              whiteSpace: "pre-wrap",
              lineHeight: 1.5,
            }}
          >
            {m.text}
          </div>
        ))}
        {busy && <div className="muted" style={{ fontSize: 13 }}>Thinking…</div>}
      </div>

      {msgs.length <= 1 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "10px 0" }}>
          {CHAT_SUGGESTIONS.map((s) => (
            <button key={s} className="btn-mini" onClick={() => send(s)}>{s}</button>
          ))}
        </div>
      )}

      <form
        onSubmit={(e) => { e.preventDefault(); send(input); }}
        style={{ display: "flex", gap: 8, marginTop: 10, borderTop: "1px solid var(--border)", paddingTop: 10 }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about your marketing…"
          style={{ flex: 1, padding: "10px 12px", border: "1px solid var(--border)", borderRadius: 10, fontSize: 14 }}
        />
        <button className="btn" style={{ width: "auto", padding: "9px 18px" }} disabled={busy || !input.trim()}>Send</button>
      </form>
    </div>
  );
}
