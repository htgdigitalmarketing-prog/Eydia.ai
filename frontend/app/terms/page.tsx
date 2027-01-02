import { LandingHeader, LandingFooter } from "@/components/landing-kit";

export default function TermsAndConditions() {
  return (
    <div className="lp" style={{ background: "#faf9ff", minHeight: "100vh" }}>
      <LandingHeader />
      <div className="legal" style={{ maxWidth: 820, margin: "0 auto", padding: "48px 20px 64px", fontFamily: "'Hind', system-ui, sans-serif", lineHeight: 1.7, color: "#3d3866" }}>
      <h1 style={{ fontSize: 28, fontWeight: 600, marginBottom: 8 }}>Terms and Conditions</h1>
      <p style={{ color: "#666", marginBottom: 32 }}>Last updated: September 12, 2026</p>

      <p>Welcome to Eydia, a Google Business Profile &amp; WhatsApp automation platform operated by Eydia.ai (&quot;Company&quot;, &quot;we&quot;, &quot;us&quot;). By accessing or using the Service at eydia.in and its associated APIs, you agree to be bound by these Terms.</p>

      <h2 style={{ fontSize: 20, fontWeight: 600, marginTop: 32 }}>1. Definitions</h2>
      <ul>
        <li><strong>Service</strong> — the Eydia platform including the web application, APIs, and all related features.</li>
        <li><strong>User / You</strong> — any individual or business entity that creates an account on the Service.</li>
        <li><strong>Subscription</strong> — a paid plan that grants access to specific features and usage limits.</li>
      </ul>

      <h2 style={{ fontSize: 20, fontWeight: 600, marginTop: 32 }}>2. Account registration</h2>
      <p>You must provide accurate and complete information when creating an account. You are responsible for maintaining the security of your account credentials. You must be at least 18 years of age to use the Service.</p>

      <h2 style={{ fontSize: 20, fontWeight: 600, marginTop: 32 }}>3. Use of the Service</h2>
      <p>You agree to use the Service in compliance with all applicable laws, including Meta&apos;s WhatsApp Business Policy and Commerce Policy. You shall not:</p>
      <ul>
        <li>Send spam, unsolicited messages, or messages that violate WhatsApp&apos;s policies.</li>
        <li>Use the Service for any illegal, harmful, or fraudulent activity.</li>
        <li>Attempt to gain unauthorized access to other users&apos; accounts or data.</li>
        <li>Resell or redistribute the Service without written permission.</li>
      </ul>

      <h2 style={{ fontSize: 20, fontWeight: 600, marginTop: 32 }}>4. Subscriptions and payments</h2>
      <p>Paid plans are billed as per the selected plan (monthly or annual). Payments are processed through Razorpay and/or Stripe. All fees are exclusive of applicable taxes (GST) unless stated otherwise. We reserve the right to change pricing with 30 days&apos; notice.</p>

      <h2 style={{ fontSize: 20, fontWeight: 600, marginTop: 32 }}>5. WhatsApp and Meta integration</h2>
      <p>The Service uses Meta&apos;s WhatsApp Cloud API. Your use of WhatsApp features is subject to Meta&apos;s terms and policies. We are not responsible for changes or disruptions to Meta&apos;s APIs. Message delivery depends on Meta&apos;s infrastructure and recipient availability.</p>

      <h2 style={{ fontSize: 20, fontWeight: 600, marginTop: 32 }}>6. Data ownership</h2>
      <p>You retain ownership of your data (contacts, messages, templates, campaigns). We do not sell your data to third parties. We may use anonymized, aggregated data for improving the Service.</p>

      <h2 style={{ fontSize: 20, fontWeight: 600, marginTop: 32 }}>7. Service availability</h2>
      <p>We strive for high availability but do not guarantee uninterrupted service. Scheduled maintenance will be communicated in advance. We are not liable for downtime caused by Meta, payment processors, or force majeure events.</p>

      <h2 style={{ fontSize: 20, fontWeight: 600, marginTop: 32 }}>8. Termination</h2>
      <p>You may cancel your account at any time. We may suspend or terminate accounts that violate these Terms. Upon termination, your data will be retained for 30 days, after which it may be permanently deleted.</p>

      <h2 style={{ fontSize: 20, fontWeight: 600, marginTop: 32 }}>9. Limitation of liability</h2>
      <p>To the maximum extent permitted by law, Eydia.ai shall not be liable for any indirect, incidental, or consequential damages arising from the use of the Service. Our total liability shall not exceed the amount paid by you in the 12 months preceding the claim.</p>

      <h2 style={{ fontSize: 20, fontWeight: 600, marginTop: 32 }}>10. Governing law</h2>
      <p>These Terms shall be governed by the laws of India. Any disputes shall be subject to the exclusive jurisdiction of the courts in India.</p>

      <h2 style={{ fontSize: 20, fontWeight: 600, marginTop: 32 }}>11. Contact</h2>
      <p><strong>Eydia.ai</strong><br />Email: heltogtechnologies@gmail.com</p>
      </div>
      <LandingFooter />
    </div>
  );
}
