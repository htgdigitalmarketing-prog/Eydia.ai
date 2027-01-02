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
  useEffect(() => { setLoggedIn(!!getToken()); }, []);
  useEffect(() => { api.publicPlans().then((r) => setLivePlans(r.plans)).catch(() => setLivePlans(null)); }, []);
  useEffect(() => { api.publicClients().then((r) => setClients(r.clients)).catch(() => setClients([])); }, []);
  useEffect(() => { api.publicWork().then((r) => setWork(r.items)).catch(() => setWork([])); }, []);

  const cta = loggedIn ? "/dashboard" : "/register";
  const inr0 = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
  const pickPlan = (id: string) => { clearProduct(); try { localStorage.setItem("eydia_selected_plan", id); } catch { /* ignore */ } };

  // ----- Pricing model (all real, backend-driven) -----
  const paidPlans = useMemo(() => (livePlans ?? []).filter((p) => p.price > 0 && (p.cycle_prices?.length ?? 0) > 0), [livePlans]);
  // Duration options from the first plan's cycles (monthly → yearly).
  const cycles: CyclePrice[] = useMemo(() => {
    const cp = paidPlans[0]?.cycle_prices ?? [];
    return [...cp].sort((a, b) => a.months - b.months);
  }, [paidPlans]);
  const [cycleKey, setCycleKey] = useState<string>("");
  const [planId, setPlanId] = useState<string>("");
  // Default: longest cycle (best value) + the "most popular" plan.
  useEffect(() => {
    if (cycles.length && !cycleKey) setCycleKey(cycles[cycles.length - 1].key);
  }, [cycles, cycleKey]);
  useEffect(() => {
    if (paidPlans.length && !planId) {
      const pop = paidPlans.length >= 3 ? paidPlans[Math.floor(paidPlans.length / 2)] : paidPlans[0];
      setPlanId(pop.id);
    }
  }, [paidPlans, planId]);

  const cycleOf = (p: PublicPlan) => p.cycle_prices?.find((c) => c.key === cycleKey) ?? p.cycle_prices?.[p.cycle_prices.length - 1];
  const selectedPlan = paidPlans.find((p) => p.id === planId) ?? paidPlans[0];
  const selectedCycle = selectedPlan ? cycleOf(selectedPlan) : undefined;
  const popularId = paidPlans.length >= 3 ? paidPlans[Math.floor(paidPlans.length / 2)]?.id : paidPlans[0]?.id;

  // Lowest per-month (on the best/longest cycle) for the hero "from ₹…/month".
  const fromPrice = useMemo(() => {
    const last = cycles[cycles.length - 1]?.key;
    const vals = paidPlans.map((p) => p.cycle_prices?.find((c) => c.key === last)?.per_month ?? p.price).filter(Boolean);
    return vals.length ? Math.min(...vals) : null;
  }, [paidPlans, cycles]);

  const planHref = (id: string) => loggedIn ? "/dashboard" : `/register?plan=${id}&cycle=${cycleKey}&dash=${encodeURIComponent("/dashboard")}`;
  const planFeatures = (p?: PublicPlan) => p ? Object.keys(LP_FEATURE_LABELS).filter((k) => p.features?.[k]).slice(0, 6).map((k) => LP_FEATURE_LABELS[k]) : [];

  const VERTICALS = [
    { img: "/illustrations/clinic.webp", alt: "Illustration of a friendly doctor in a clinic", t: "Clinics & wellness", d: "Book visits on WhatsApp" },
    { img: "/illustrations/shop-electronics.webp", alt: "Illustration of a shopkeeper in an electronics store", t: "Shops & showrooms", d: "Answer stock & price questions" },
    { img: "/illustrations/homestay.webp", alt: "Illustration of a homestay host welcoming guests", t: "Hotels & homestays", d: "Thank every guest who reviews" },
    { img: "/illustrations/coaching.webp", alt: "Illustration of a teacher at a blackboard", t: "Coaching & schools", d: "Follow up on admission enquiries" },
  ];

  return (
    <div>
      <LandingHeader active="/" />

      <main className="exh">
        {/* ===== Hero ===== */}
        <section className="ex-hero">
          <div className="ex-wrap ex-hero-in">
            <div>
              <span className="ex-pill">⭐ Reviews · 💬 WhatsApp · 🎯 Leads</span>
              <h1 className="ex-h1">Every customer <span className="ex-mark">gets a reply</span>, even when your shop is busy</h1>
              <p className="ex-lead">Eydia answers your Google reviews and WhatsApp messages with AI, and saves every enquiry as a lead. One login for everything.</p>
              <div className="ex-hero-cta">
                <a href="#pricing" className="ex-btn ex-btn-purple ex-btn-lg">{fromPrice ? `See plans from ${inr0(fromPrice)}/month` : "See plans"}</a>
                <a href={WA_LINK} target="_blank" rel="noopener noreferrer" className="ex-btn ex-btn-wa ex-btn-lg">Ask us on WhatsApp</a>
              </div>
              <p className="ex-hero-fine">{fromPrice ? `${inr0(fromPrice)} is the 1-year plan price. ` : ""}GST included. Cancel anytime.</p>
            </div>

            <div className="ex-hero-visual">
              <div className="ex-shopcard">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/illustrations/shop-electronics.webp" alt="Illustration of a shopkeeper at Sharma Electronics replying to a customer on WhatsApp" width={760} height={646} />
                <div className="ex-chat">
                  <div className="ex-chat-b ex-chat-in">Hi! Do you have the 1.5 ton inverter AC in stock?</div>
                  <div className="ex-chat-b ex-chat-out">Yes, we do! It&apos;s ₹34,990 with free installation. Would you like to book a visit today?</div>
                  <div className="ex-chat-tag">Answered by Eydia AI</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ===== Three daily jobs ===== */}
        <section className="ex-sec ex-sec-lav">
          <div className="ex-wrap">
            <div className="ex-eyebrow">WHAT EYDIA DOES</div>
            <h2 className="ex-h2">Three daily jobs Eydia takes off your hands</h2>

            <div className="ex-jobs">
              {/* WhatsApp */}
              <div className="ex-job">
                <div className="ex-job-visual">
                  <div className="ex-mini">
                    <div className="ex-mini-b ex-mini-in">Hi! Do you have the 1.5 ton inverter AC in stock?</div>
                    <div className="ex-mini-b ex-mini-out">Yes! ₹34,990 with free installation. Book a visit today?</div>
                    <div className="ex-mini-b ex-mini-in">Yes please, around 5pm.</div>
                    <div className="ex-mini-b ex-mini-out">Booked for 5:00 PM ✅ Our team will call to confirm.</div>
                  </div>
                </div>
                <div>
                  <div className="ex-job-ic" style={{ background: "var(--ex-green-bg)" }}>💬</div>
                  <h3>Answer WhatsApp, day and night</h3>
                  <p>The AI chatbot answers in your customer&apos;s own language and books visits <b>24 hours a day</b>. Step into any chat yourself and the AI waits — it starts again after 15 minutes.</p>
                  <p className="ex-job-also">Also: offers to many customers at once, approved templates, delivery reports.</p>
                  <Link href="/whatsapp-marketing" className="ex-job-link">More about WhatsApp →</Link>
                </div>
              </div>

              {/* Google */}
              <div className="ex-job rev">
                <div className="ex-job-visual">
                  <div className="ex-rev">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span className="ex-rev-name">Rohit Kumar</span>
                      <span className="ex-rev-stars">★★★★★</span>
                    </div>
                    <p className="ex-rev-txt">Great service and genuinely helpful staff. Installation was quick!</p>
                    <div className="ex-rev-reply"><b>⚡ Eydia AI replied:</b> Thank you, Rohit! We&apos;re glad we could help. 🙏</div>
                  </div>
                </div>
                <div>
                  <div className="ex-job-ic" style={{ background: "var(--ex-lav-2)" }}>⭐</div>
                  <h3>Come higher on Google</h3>
                  <p><b>Local SEO</b> that helps nearby customers find you. Customers scan your Magic QR Code to write a review, and Eydia replies <b>in seconds</b>.</p>
                  <p className="ex-job-also">Also: posts on schedule, your profile completed in one click, keywords for your area, and a one-page website.</p>
                  <Link href="/google-business-profile" className="ex-job-link">More about Google reviews →</Link>
                </div>
              </div>

              {/* Leads */}
              <div className="ex-job">
                <div className="ex-job-visual">
                  <div className="ex-mini" style={{ background: "#fff" }}>
                    <div className="ex-leadrow"><div><div className="nm">Priya Sharma</div><div className="src">From WhatsApp · wants a demo</div></div><span className="ex-tag-hot">Ready to buy</span></div>
                    <div className="ex-leadrow"><div><div className="nm">Amit Verma</div><div className="src">From Google · asked price</div></div><span className="ex-tag-warm">Following up</span></div>
                    <div className="ex-leadrow" style={{ marginBottom: 0 }}><div><div className="nm">Sana Khan</div><div className="src">From website form</div></div><span className="ex-tag-warm">New</span></div>
                  </div>
                </div>
                <div>
                  <div className="ex-job-ic" style={{ background: "var(--ex-yellow-s)" }}>🎯</div>
                  <h3>Follow up on every lead</h3>
                  <p>Enquiries from Google, WhatsApp and your website land in <b>one list</b>. AI marks who is ready to buy and follows up for you.</p>
                  <p className="ex-job-also">Also: reminders, notes, and revenue tracked by source so nothing slips.</p>
                  <Link href="/features" className="ex-job-link">See all features →</Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ===== Real team band ===== */}
        <section className="ex-sec">
          <div className="ex-wrap">
            <div className="ex-team">
              <div className="rt">
                <h2>Not just AI. A <b>real team</b> behind it</h2>
                <p>AI does the daily work. When there is a problem, or you want someone to manage it all for you, our team takes over.</p>
                <div className="ex-team-stats">
                  <div className="ex-team-stat"><div className="v">10+ years</div><div className="l">managing Google Business Profiles</div></div>
                  <div className="ex-team-stat"><div className="v">4,000+</div><div className="l">clients served</div></div>
                </div>
                <div style={{ marginTop: 24 }}>
                  <a href={WA_LINK} target="_blank" rel="noopener noreferrer" className="ex-btn ex-btn-yellow">Talk to our team</a>
                </div>
              </div>
              <div className="ex-team-img">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/illustrations/team.webp" alt="Illustration of the diverse Eydia support team saying Namaste" width={720} height={360} loading="lazy" />
              </div>
            </div>
          </div>
        </section>

        {/* ===== Pricing ===== */}
        <section id="pricing" className="ex-sec ex-sec-lav">
          <div className="ex-wrap">
            <div className="ex-eyebrow">PRICING</div>
            <h2 className="ex-h2">Pick, check the total, buy</h2>
            <p className="ex-lead" style={{ marginTop: 8 }}>GST included. Full refund within 7 days of your first payment.</p>

            {paidPlans.length === 0 ? (
              <div style={{ marginTop: 28, opacity: .6 }}>Loading plans…</div>
            ) : (
              <div className="ex-price-grid">
                {/* Left: duration toggle + plan radios */}
                <div>
                  <div className="ex-toggle">
                    {cycles.map((c) => (
                      <button key={c.key} className={cycleKey === c.key ? "on" : ""} onClick={() => setCycleKey(c.key)}>
                        <span className="d">{c.label}</span>
                        <span className="o">{c.discount_percent > 0 ? `${c.discount_percent}% off` : "Full price"}</span>
                      </button>
                    ))}
                  </div>

                  {paidPlans.map((p) => {
                    const c = cycleOf(p);
                    return (
                      <button key={p.id} className={`ex-plan ${planId === p.id ? "on" : ""}`} onClick={() => setPlanId(p.id)}>
                        <span className="ex-plan-radio" />
                        <span className="ex-plan-main">
                          <span className="ex-plan-row">
                            <span style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                              <span className="ex-plan-name">{p.name}</span>
                              {p.id === popularId && <span className="ex-badge-best">Best value</span>}
                            </span>
                            <span className="ex-plan-price">{inr0(c?.per_month ?? p.price)}<span>/mo</span></span>
                          </span>
                          {p.description && <span className="ex-plan-desc">{p.description}</span>}
                        </span>
                      </button>
                    );
                  })}

                  <div className="ex-plan-trust">
                    <span>🔒 7-day full refund</span>
                    <span>✅ Cancel anytime</span>
                    <span>🧾 GST included</span>
                    <span>📱 Android &amp; iPhone app</span>
                  </div>
                </div>

                {/* Right: order summary */}
                {selectedPlan && selectedCycle && (
                  <div className="ex-order">
                    <h3>Your order</h3>
                    <div className="ex-order-row"><span>{selectedPlan.name} · {selectedCycle.label}</span><span>{inr0(selectedCycle.per_month)}/mo</span></div>
                    {selectedCycle.list > selectedCycle.price && (
                      <div className="ex-order-row save"><span>You save ({selectedCycle.discount_percent}% off)</span><span>− {inr0(selectedCycle.list - selectedCycle.price)}</span></div>
                    )}
                    <div className="ex-order-row total"><span>Pay today</span><span>{inr0(selectedCycle.price)}</span></div>
                    <div style={{ fontSize: 12.5, color: "var(--ex-muted-2)", marginTop: 4 }}>for {selectedCycle.label.toLowerCase()}, GST included</div>

                    <Link href={planHref(selectedPlan.id)} onClick={() => pickPlan(selectedPlan.id)} className="ex-btn ex-btn-yellow" style={{ width: "100%", marginTop: 16 }}>Buy now</Link>
                    <a href={WA_LINK} target="_blank" rel="noopener noreferrer" className="ex-btn ex-btn-wa" style={{ width: "100%", marginTop: 10 }}>Not sure? Ask us on WhatsApp</a>
                    <p className="ex-order-fine">UPI, card, net banking or wallet. Meta charges separately for WhatsApp messages.</p>

                    {planFeatures(selectedPlan).length > 0 && (
                      <ul className="ex-order-feats">
                        {planFeatures(selectedPlan).map((f) => <li key={f}>{f}</li>)}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}
            <div style={{ textAlign: "center", marginTop: 26 }}>
              <Link href="/pricing" className="ex-btn ex-btn-ghost">See full pricing →</Link>
            </div>
          </div>
        </section>

        {/* ===== After you buy ===== */}
        <section className="ex-sec">
          <div className="ex-wrap">
            <div className="ex-eyebrow">AFTER YOU BUY</div>
            <h2 className="ex-h2">Live in three simple steps</h2>
            <div className="ex-steps">
              <div className="ex-step"><div className="n">1</div><h3>Connect</h3><p>Link your Google Business Profile and WhatsApp. Your branches, reviews and chats come in by themselves.</p></div>
              <div className="ex-step"><div className="n">2</div><h3>Switch on AI</h3><p>It writes review replies, posts, WhatsApp messages and follow-ups in your tone.</p></div>
              <div className="ex-step"><div className="n">3</div><h3>Watch it grow</h3><p>See rating, rank and new leads on your computer or in the Android and iPhone app.</p></div>
            </div>
          </div>
        </section>

        {/* ===== Made for businesses like yours ===== */}
        <section className="ex-sec ex-sec-lav">
          <div className="ex-wrap">
            <div className="ex-eyebrow">WHO IT&apos;S FOR</div>
            <h2 className="ex-h2">Made for businesses like yours</h2>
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
          </div>
        </section>

        {/* ===== Clients ===== */}
        <section className="ex-sec">
          <div className="ex-wrap ex-clients">
            <div className="ex-eyebrow">ALREADY USING EYDIA</div>
            <h2 className="ex-h2">Trusted by growing businesses</h2>
            <p className="names">
              {clients.length > 0
                ? clients.map((c) => c.name).join(" · ")
                : "Kairali Ayurvedic Group · The Aesthetic World · Admire Homes · myBathspace · Alluring Decors · Jay P Homestay · Vedanta Well Care Center · P SP Education"}
            </p>
            {work.length > 0 && <Link href="/our-work" className="ex-btn ex-btn-ghost">See our work →</Link>}
          </div>
        </section>

        {/* ===== Before you buy: contact + FAQ ===== */}
        <section className="ex-sec ex-sec-lav">
          <div className="ex-wrap">
            <div className="ex-contact-card">
              <h3>Want to talk to a person first?</h3>
              <p>Call or WhatsApp our Noida team — we&apos;re happy to help before you buy.</p>
              <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
                <a href={`tel:+${WA_NUMBER}`} className="ex-btn ex-btn-purple">Call +91 96438 18643</a>
                <a href={WA_LINK} target="_blank" rel="noopener noreferrer" className="ex-btn ex-btn-wa">Chat on WhatsApp</a>
              </div>
            </div>

            <div style={{ textAlign: "center" }}>
              <div className="ex-eyebrow">BEFORE YOU BUY</div>
              <h2 className="ex-h2">Questions, answered</h2>
            </div>
            <div className="ex-faq">
              <details><summary>Is GST extra?</summary><p>No. Every price on this page already includes GST.</p></details>
              <details><summary>Can I cancel?</summary><p>Yes, anytime, from the Billing page. Your plan keeps working until the paid period ends. On your first payment, you can ask for a full refund within 7 days.</p></details>
              <details><summary>Is it the official WhatsApp?</summary><p>Yes. Eydia uses the official WhatsApp Business API approved by Meta, so your number stays safe and verified. Meta charges separately for the messages you send.</p></details>
              <details><summary>Do I need a credit card to start?</summary><p>No credit card is needed to create your account and explore. You only pay when you choose a plan.</p></details>
            </div>
          </div>
        </section>

        {/* ===== Final CTA ===== */}
        <section className="ex-sec">
          <div className="ex-wrap" style={{ textAlign: "center" }}>
            <h2 className="ex-h2">Ready to get every customer a reply?</h2>
            <p className="ex-lead" style={{ margin: "12px auto 0", maxWidth: 520 }}>Join thousands of Indian businesses managing Google, WhatsApp and leads with Eydia.</p>
            <div style={{ display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap", marginTop: 22 }}>
              <Link href={cta} onClick={clearProduct} className="ex-btn ex-btn-purple ex-btn-lg">Get started</Link>
              <a href="#pricing" className="ex-btn ex-btn-ghost ex-btn-lg">See plans</a>
            </div>
          </div>
        </section>
      </main>

      <LandingFooter />
    </div>
  );
}
