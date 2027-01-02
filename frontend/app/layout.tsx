import type { Metadata, Viewport } from "next";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export const metadata: Metadata = {
  title: "Eydia.ai — Automate · Engage · Grow",
  description: "WhatsApp marketing, Google Reviews/GBP and Lead Management in one intelligent workspace — Automate · Engage · Grow.",
  icons: { icon: "/favicon.svg" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* Google Tag Manager (GTM-P47FBD7T) — loaded on every page. */}
        <script async src="https://www.googletagmanager.com/gtm.js?id=GTM-P47FBD7T" />
        <script
          dangerouslySetInnerHTML={{
            __html:
              "window.dataLayer = window.dataLayer || [];function gtag(){dataLayer.push(arguments);}gtag('js', new Date());",
          }}
        />

        {/* Inter — used across the whole site. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap"
          rel="stylesheet"
        />
        {/* Landing/marketing display + body fonts (Baloo 2 rounded headings, Hind body). */}
        <link
          href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@500;600;700;800&family=Hind:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      {/* suppressHydrationWarning: browser extensions (e.g. ColorZilla adds
          cz-shortcut-listen) mutate <body> before React hydrates. */}
      <body suppressHydrationWarning>
        {/* Google Tag Manager (noscript) — works without JavaScript. */}
        <noscript>
          <iframe
            src="https://www.googletagmanager.com/ns.html?id=GTM-P47FBD7T"
            height="0"
            width="0"
            style={{ display: "none", visibility: "hidden" }}
          />
        </noscript>
        {children}
      </body>
    </html>
  );
}
