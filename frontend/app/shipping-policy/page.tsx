import { LandingHeader, LandingFooter } from "@/components/landing-kit";

export default function ShippingPolicy() {
  return (
    <div className="lp" style={{ background: "#faf9ff", minHeight: "100vh" }}>
      <LandingHeader />
      <div className="legal" style={{ maxWidth: 820, margin: "0 auto", padding: "48px 20px 64px", fontFamily: "'Hind', system-ui, sans-serif", lineHeight: 1.7, color: "#3d3866" }}>
      <h1 style={{ fontSize: 28, fontWeight: 600, marginBottom: 8 }}>Shipping Policy</h1>
      <p style={{ color: "#666", marginBottom: 32 }}>Last updated: September 12, 2026</p>

      <h2 style={{ fontSize: 20, fontWeight: 600, marginTop: 32 }}>Digital service — no physical shipping</h2>
      <p>Eydia is a Software-as-a-Service (SaaS) platform. All services are delivered digitally over the internet. There are no physical products, and therefore no physical shipping is involved.</p>

      <h2 style={{ fontSize: 20, fontWeight: 600, marginTop: 32 }}>Service activation</h2>
      <p>Upon successful payment, your subscription is activated immediately. You will have instant access to the features included in your selected plan. No waiting period or delivery time applies.</p>

      <h2 style={{ fontSize: 20, fontWeight: 600, marginTop: 32 }}>Access</h2>
      <p>The Service is accessible via any modern web browser at <strong>eydia.in</strong>. No software installation is required. The Service is available 24/7, subject to scheduled maintenance and the terms outlined in our Terms and Conditions.</p>

      <h2 style={{ fontSize: 20, fontWeight: 600, marginTop: 32 }}>Contact</h2>
      <p>For any questions: <strong>heltogtechnologies@gmail.com</strong></p>
      </div>
      <LandingFooter />
    </div>
  );
}
