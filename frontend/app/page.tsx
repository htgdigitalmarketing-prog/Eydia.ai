"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { getToken } from "@/lib/auth";
import { api, PublicPlan, PublicClient, PublicWorkItem, CyclePrice } from "@/lib/api";
import { LandingHeader, LandingFooter } from "@/components/landing-kit";
import { LP_FEATURE_LABELS } from "@/lib/landing-data";
import { clearProduct } from "@/lib/product-context";

const WA_NUMBER = "919643818643";
const WA_LINK = `https://wa.me/${WA_NUMBER}`;

// Eydia.ai marketing homepage — friendly, plain-language design for Indian
// local businesses. Content/pricing come from the backend (public endpoints);
// this only restyles the presentation.
export default function Landing() {
  const [loggedIn, setLoggedIn] = useState(false);
  const [livePlans, setLivePlans] = useState<PublicPlan[] | null>(null);
  const [clients, setClients] = useState<PublicClient[]>([]);
  const [work, setWork] = useState<PublicWorkItem[]>([]);
  const [phone, setPhone] = useState("");
  useEffect(() => { setLoggedIn(!!getToken()); }, []);
  useEffect(() => { api.publicPlans().then((r) => setLivePlans(r.plans)).catch(() => setLivePlans(null)); }, []);
  useEffect(() => { api.publicClients().then((r) => setClients(r.clients)).catch(() => setClients([])); }, []);
  useEffect(() => { api.publicWork().then((r) => setWork(r.items)).catch(() => setWork([])); }, []);

  const cta = loggedIn ? "/dashboard" : "/register";
  const inr0 = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
  const pickPlan = (id: string) => { clearProduct(); try { localStorage.setItem("eydia_selected_plan", id); } catch { /* ignore */ } };

  // ----- Pricing model (all real, backend-driven) -----
  // Show the richest plan first (highest price = the combined plan), like the design.
  const paidPlans = useMemo(
    () => (livePlans ?? []).filter((p) => p.price > 0 && (p.cycle_prices?.length ?? 0) > 0).sort((a, b) => b.price - a.price),
    [livePlans],
  );
  const cycles: CyclePrice[] = useMemo(() => {
    const cp = paidPlans[0]?.cycle_prices ?? [];
    return [...cp].sort((a, b) => a.months - b.months);
  }, [paidPlans]);
  const [cycleKey, setCycleKey] = useState<string>("");
  const [planId, setPlanId] = useState<string>("");
  useEffect(() => { if (cycles.length && !cycleKey) setCycleKey(cycles[cycles.length - 1].key); }, [cycles, cycleKey]);
  useEffect(() => { if (paidPlans.length && !planId) setPlanId(paidPlans[0].id); }, [paidPlans, planId]);

  const cycleOf = (p: PublicPlan) => p.cycle_prices?.find((c) => c.key === cycleKey) ?? p.cycle_prices?.[p.cycle_prices.length - 1];
  const selectedPlan = paidPlans.find((p) => p.id === planId) ?? paidPlans[0];
  const selectedCycle = selectedPlan ? cycleOf(selectedPlan) : undefined;
  const popularId = paidPlans[0]?.id; // richest plan = "Best value"

  const fromPrice = useMemo(() => {
    const last = cycles[cycles.length - 1]?.key;
    const vals = paidPlans.map((p) => p.cycle_prices?.find((c) => c.key === last)?.per_month ?? p.price).filter(Boolean);
    return vals.length ? Math.min(...vals) : null;
  }, [paidPlans, cycles]);

  const planHref = (id: string) => loggedIn
    ? "/dashboard"
    : `/register?plan=${id}&cycle=${cycleKey}${phone ? `&phone=${encodeURIComponent(phone)}` : ""}&dash=${encodeURIComponent("/dashboard")}`;
  const allFeatures = (p?: PublicPlan) => p ? Object.keys(LP_FEATURE_LABELS).filter((k) => p.features?.[k]).map((k) => LP_FEATURE_LABELS[k]) : [];

  const STATS = [
    { n: "10+", t: "Years", s: "of experience" },
    { n: "4,000+", t: "Clients", s: "served" },
    { n: "4.8", t: "Google", s: "206 reviews" },
    { n: "4.8", t: "App Store", s: "120 ratings" },
    { n: "4.6", t: "Google Play", s: "150 ratings" },
    { n: "4.6", t: "Trustpilot", s: "110 reviews" },
  ];

  const VERTICALS = [
    { img: "/illustrations/clinic.webp", alt: "Illustration of a friendly doctor in a clinic", t: "Clinics and wellness", d: "Book visits on WhatsApp" },
    { img: "/illustrations/shop-saree.webp", alt: "Illustration of a shopkeeper in a saree store", t: "Shops and showrooms", d: "Answer stock and price questions" },
    { img: "/illustrations/homestay.webp", alt: "Illustration of a homestay host welcoming guests", t: "Hotels and homestays", d: "Thank every guest who reviews" },
    { img: "/illustrations/coaching.webp", alt: "Illustration of a teacher at a blackboard", t: "Coaching and schools", d: "Follow up on admission enquiries" },
  ];

  return (
    <div>
      <LandingHeader active="/" />

      <main className="exh">
        {/* ===== Hero ===== */}
        <section className="ex-hero">
          <div className="ex-wrap ex-hero-in">
            <div>
              <span className="ex-pill">Reviews · WhatsApp · Leads</span>
              <h1 className="ex-h1">Every customer<br /><span className="ex-mark">gets a reply</span>,<br />even when your<br />shop is busy</h1>
              <p className="ex-lead">Eydia answers your Google reviews and WhatsApp messages with AI, and saves every enquiry as a lead. One login for everything.</p>
              <div className="ex-hero-cta">
                <a href="#pricing" className="ex-btn ex-btn-purple ex-btn-lg">{fromPrice ? `See plans from ${inr0(fromPrice)}/month` : "See plans"}</a>
                <a href={WA_LINK} target="_blank" rel="noopener noreferrer" className="ex-btn ex-btn-ghost ex-btn-lg">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M21 11.5a8.38 8.38 0 0 1-8.5 8.5 8.5 8.5 0 0 1-3.8-.9L3 21l1.9-5.7A8.38 8.38 0 0 1 4 11.5 8.5 8.5 0 0 1 12.5 3 8.38 8.38 0 0 1 21 11.5Z"/></svg>
                  Ask us on WhatsApp
                </a>
              </div>
              <p className="ex-hero-fine">{fromPrice ? `${inr0(fromPrice)} is the 1-year plan price. ` : ""}GST included. Cancel anytime.</p>
            </div>

            <div className="ex-hero-visual">
              <div className="ex-shopcard">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/illustrations/shop-electronics.webp" alt="Illustration of a shopkeeper at Sharma Electronics replying to a customer on WhatsApp" width={760} height={646} />
                <div className="ex-chat">
                  <div className="ex-chat-head"><b>Sharma Electronics</b><span>Example chat</span></div>
                  <div className="ex-chat-b ex-chat-in">Hi! Do you have the 1.5 ton inverter AC in stock?</div>
                  <div className="ex-chat-b ex-chat-out">Yes, we do! It&apos;s ₹34,990 with free installation. Would you like to book a visit today?</div>
                  <div className="ex-chat-tag">Answered by Eydia AI</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ===== Stats bar ===== */}
        <section className="ex-stats">
          <div className="ex-wrap ex-stats-in">
            {STATS.map((s) => (
              <div key={s.t} className="ex-stat">
                <span className="n">{s.n}</span>
                <span className="tl"><b>{s.t}</b><span>{s.s}</span></span>
              </div>
            ))}
          </div>
        </section>

        {/* ===== Three daily jobs ===== */}
        <section className="ex-sec">
          <div className="ex-wrap">
            <h2 className="ex-h2 ex-h2-left">Three daily jobs Eydia takes off your hands</h2>

            <div className="ex-jobs2">
              {/* WhatsApp — green */}
              <div className="ex-jobc green">
                <h3>Answer WhatsApp, day and night</h3>
                <p>The AI chatbot answers in your customer&apos;s own language and books visits <b>24 hours a day</b>. Step into any chat yourself and the AI waits. It starts again after 15 minutes.</p>
                <div className="ex-mini">
                  <div className="ex-mini-b ex-mini-in">Yes please, around 5pm.</div>
                  <div className="ex-mini-b ex-mini-out">Booked for 5:00 PM. Our team will call to confirm.</div>
                </div>
                <p className="ex-job-also">Also: offers to many customers at once, approved templates, delivery reports.</p>
                <Link href="/whatsapp-marketing" className="ex-job-link">More about WhatsApp →</Link>
              </div>

              {/* Google — yellow */}
              <div className="ex-jobc yellow">
                <h3>Come higher on Google</h3>
                <p><b>Local SEO</b> that helps nearby customers find you. Customers scan your Magic QR Code to write a review, and Eydia replies <b>in seconds</b>.</p>
                <div className="ex-rev">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span className="ex-rev-name">Rohit Kumar</span>
                    <span className="ex-rev-stars">★★★★★</span>
                  </div>
                  <p className="ex-rev-txt">Great service and genuinely helpful staff. Installation was quick!</p>
                  <div className="ex-rev-reply">Thank you, Rohit! We&apos;re glad we could help.</div>
                </div>
                <p className="ex-job-also">Also: posts on schedule, your profile completed in one click, keywords for your area, and a one-page website.</p>
                <Link href="/google-business-profile" className="ex-job-link">More about Google reviews →</Link>
              </div>

              {/* Leads — lavender, full width */}
              <div className="ex-jobc lav wide">
                <div className="ex-jobc-wide-in">
                  <div>
                    <h3>Follow up on every lead</h3>
                    <p>Enquiries from Google, WhatsApp and your website land in <b>one list</b>. AI marks who is ready to buy and follows up for you.</p>
                  </div>
                  <div>
                    <div className="ex-leadlist">
                      <div className="ex-leadrow"><span className="q">1.5 ton AC, visit at 5 PM</span><span className="src">WhatsApp</span><span className="ex-tag-hot">Ready to buy</span></div>
                      <div className="ex-leadrow"><span className="q">Washing machine price</span><span className="src">Google</span><span className="ex-tag-warm">Follow up today</span></div>
                      <div className="ex-leadrow"><span className="q">Repair enquiry</span><span className="src">Website</span><span className="ex-tag-new">New</span></div>
                    </div>
                    <div className="ex-leadlist-cap">Example leads</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ===== Real team band (lavender) ===== */}
        <section className="ex-sec ex-sec-lav">
          <div className="ex-wrap ex-team">
            <div className="rt">
              <h2 className="ex-h2 ex-h2-left">Not just AI. A <span className="ex-mark">real team</span> behind it</h2>
              <p className="ex-lead">AI does the daily work. When there is a problem, or you want someone to manage it all for you, our team takes over.</p>
              <div className="ex-team-stats">
                <div className="ex-team-stat"><div className="v">10+ years</div><div className="l">managing Google Business Profiles</div></div>
                <div className="ex-team-stat"><div className="v">4,000+</div><div className="l">clients served</div></div>
              </div>
              <div style={{ marginTop: 24 }}>
                <a href={WA_LINK} target="_blank" rel="noopener noreferrer" className="ex-btn ex-btn-purple">Talk to our team</a>
              </div>
            </div>
            <div className="ex-team-img">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/illustrations/team.webp" alt="Illustration of the diverse Eydia support team saying Namaste" width={720} height={360} loading="lazy" />
            </div>
          </div>
        </section>

        {/* ===== Pricing (navy) ===== */}
        <section id="pricing" className="ex-sec ex-pricebg">
          <div className="ex-wrap">
            <h2 className="ex-h2 ex-h2-left" style={{ color: "#fff" }}>Pick, check the total, buy</h2>
            <p className="ex-lead" style={{ marginTop: 8, color: "rgba(255,255,255,.8)" }}>GST included. Full refund within 7 days of your first payment.</p>

            {paidPlans.length === 0 ? (
              <div style={{ marginTop: 28, color: "rgba(255,255,255,.7)" }}>Loading plans…</div>
            ) : (
              <>
                <div className="ex-toggle ex-toggle-dark">
                  {cycles.map((c) => (
                    <button key={c.key} className={cycleKey === c.key ? "on" : ""} onClick={() => setCycleKey(c.key)}>
                      <span className="d">{c.label}</span>
                      <span className="o">{c.discount_percent > 0 ? `${c.discount_percent}% off` : "Full price"}</span>
                    </button>
                  ))}
                </div>

                <div className="ex-price-grid">
                  {/* Left: plan radios */}
                  <div>
                    {paidPlans.map((p) => {
                      const c = cycleOf(p);
                      return (
                        <button key={p.id} className={`ex-plan ${planId === p.id ? "on" : ""}`} onClick={() => setPlanId(p.id)}>
                          <span className="ex-plan-radio" />
                          <span className="ex-plan-main">
                            <span className="ex-plan-row">
                              <span style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                                <span className="ex-plan-name">{p.name}</span>
                                {p.id === popularId && <span className="ex-badge-best">Best value</span>}
                              </span>
                              <span className="ex-plan-price">{inr0(c?.per_month ?? p.price)}<span>per month</span></span>
                            </span>
                            {p.description && <span className="ex-plan-desc">{p.description}</span>}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Right: order summary */}
                  {selectedPlan && selectedCycle && (
                    <div className="ex-order">
                      <h3>Your order</h3>
                      <div className="ex-order-row"><span>{selectedPlan.name}</span><span>{selectedCycle.months} months</span></div>
                      {selectedCycle.list > selectedCycle.price && (
                        <div className="ex-order-row save"><span>You save</span><span>{inr0(selectedCycle.list - selectedCycle.price)}</span></div>
                      )}
                      <div className="ex-order-row total"><span>Pay today</span><span>{inr0(selectedCycle.price)}</span></div>
                      <div className="ex-order-sub">Renews every {selectedCycle.months >= 12 ? "year" : `${selectedCycle.months} months`} until you cancel.</div>

                      <label className="ex-order-label">Your mobile number</label>
                      <div className="ex-phone">
                        <span className="cc">+91</span>
                        <input inputMode="numeric" maxLength={10} placeholder="10-digit number" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))} />
                      </div>

                      <Link href={planHref(selectedPlan.id)} onClick={() => pickPlan(selectedPlan.id)} className="ex-btn ex-btn-yellow" style={{ width: "100%", marginTop: 4 }}>Pay {inr0(selectedCycle.price)}</Link>
                      <p className="ex-order-fine">UPI, card, net banking or wallet. Have a coupon? Add it on the next step. Meta charges separately for WhatsApp messages.</p>
                    </div>
                  )}
                </div>

                {/* In this plan — full width */}
                {selectedPlan && allFeatures(selectedPlan).length > 0 && (
                  <div className="ex-inplan">
                    <span className="lbl">In this plan:</span>
                    <div className="ex-inplan-list">
                      {allFeatures(selectedPlan).map((f) => <span key={f} className="ex-inplan-item">{f}</span>)}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        {/* ===== After you buy ===== */}
        <section className="ex-sec">
          <div className="ex-wrap ex-after">
            <h2 className="ex-h2 ex-h2-left">After you buy</h2>
            <ol className="ex-after-steps">
              <li><span className="n">1</span><div><b>Connect.</b> Link your Google Business Profile and WhatsApp. Your branches, reviews and chats come in by themselves.</div></li>
              <li><span className="n">2</span><div><b>Switch on AI.</b> It writes review replies, posts, WhatsApp messages and follow-ups in your tone.</div></li>
              <li><span className="n">3</span><div><b>Watch it grow.</b> See rating, rank and new leads on your computer or in the Android and iPhone app.</div></li>
            </ol>
          </div>
        </section>

        {/* ===== Made for businesses like yours ===== */}
        <section className="ex-sec ex-sec-lav">
          <div className="ex-wrap">
            <h2 className="ex-h2 ex-h2-left">Made for businesses like yours</h2>
            <div className="ex-verts">
              {VERTICALS.map((v) => (
                <div key={v.t} className="ex-vert">
                  <div className="ex-vert-img">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={v.img} alt={v.alt} width={280} height={280} loading="lazy" />
                  </div>
                  <div className="ex-vert-b"><h3>{v.t}</h3><p>{v.d}</p></div>
                </div>
              ))}
            </div>
            <p className="ex-clients-line">
              <b>Already using Eydia:</b>{" "}
              {clients.length > 0
                ? clients.map((c) => c.name).join(", ")
                : "Kairali Ayurvedic Group, The Aesthetic World, Admire Homes, myBathspace, Alluring Decors, Jay P Homestay, Vedanta Well Care Center, P SP Education"}
              .{" "}
              <Link href="/our-work" className="ex-job-link" style={{ whiteSpace: "nowrap" }}>See our work</Link>
            </p>
          </div>
        </section>

        {/* ===== Before you buy: contact + FAQ ===== */}
        <section className="ex-sec">
          <div className="ex-wrap ex-before">
            <div className="ex-before-left">
              <h2 className="ex-h2 ex-h2-left">Before you buy</h2>
              <p className="ex-lead">Want to talk to a person first? Call or WhatsApp our Noida team.</p>
              <a href={`tel:+${WA_NUMBER}`} className="ex-btn ex-btn-purple" style={{ marginTop: 6 }}>Call +91 96438 18643</a>
            </div>
            <div className="ex-faq">
              <details><summary>Is GST extra?</summary><p>No. Every price on this page already includes GST.</p></details>
              <details><summary>Can I cancel?</summary><p>Yes, anytime, from the Billing page. Your plan keeps working until the paid period ends. On your first payment, you can ask for a full refund within 7 days.</p></details>
              <details><summary>Is it the official WhatsApp?</summary><p>Yes. Eydia uses the official WhatsApp Business API approved by Meta, so your number stays safe and verified.</p></details>
              <details><summary>Are WhatsApp messages extra?</summary><p>Meta charges a small fee per conversation for the official WhatsApp API. That is billed by Meta separately from your Eydia plan.</p></details>
              <details><summary>What are AI credits?</summary><p>Each plan includes a monthly pool of AI credits for replies, posts and messages. Most businesses stay well within it; you can top up anytime if you need more.</p></details>
            </div>
          </div>
        </section>
      </main>

      <LandingFooter />
    </div>
  );
}
