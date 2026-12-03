// Product-scoped entry. When a visitor comes in from a specific product's
// marketing page (Google Business Profile or WhatsApp), we remember that so the
// in-app dashboard and the billing page focus on just that product — only the
// GBP dashboard + GBP plans, or only the WhatsApp dashboard + WhatsApp plans.
// Set on the landing-page CTAs (login / register / choose plan), cleared from
// the combined home page and via the "show all" escape hatches in-app.

export type ProductCtx = "gbp" | "whatsapp" | null;

const KEY = "eydia_product";

export function setProduct(p: "gbp" | "whatsapp") {
  try { localStorage.setItem(KEY, p); } catch { /* ignore */ }
}

export function getProduct(): ProductCtx {
  try {
    const v = localStorage.getItem(KEY);
    return v === "gbp" || v === "whatsapp" ? v : null;
  } catch {
    return null;
  }
}

export function clearProduct() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

// Does a plan belong to the given product context? Pure product plans match
// their own dashboard and exclude the other, so GBP context never surfaces a
// WhatsApp-only plan (and vice-versa). With no context, everything matches.
export function planMatchesProduct(
  features: Record<string, boolean> | undefined,
  ctx: ProductCtx,
): boolean {
  if (!ctx) return true;
  if (!features) return false;
  if (ctx === "gbp") return !!features.dash_gbp && !features.dash_whatsapp;
  return !!features.dash_whatsapp && !features.dash_gbp;
}
