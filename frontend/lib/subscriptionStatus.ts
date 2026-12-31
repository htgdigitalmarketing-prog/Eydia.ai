import type { SubscriptionStatus } from "@/lib/api";

/** Status chip colors: green=active, orange=expiring_soon, red=expired, grey=inactive, blue=renewed. */
export const STATUS_META: Record<SubscriptionStatus, { label: string; bg: string; fg: string }> = {
  active: { label: "Active", bg: "#e7f7ef", fg: "#1a7f52" },
  expiring_soon: { label: "Expiring Soon", bg: "#fff3e0", fg: "#b26a00" },
  expired: { label: "Expired", bg: "#fdecec", fg: "#c0392b" },
  inactive: { label: "Inactive", bg: "#eef1f2", fg: "#54656f" },
  renewed: { label: "Renewed", bg: "#e7f0ff", fg: "#1877f2" },
};

export function statusMeta(status: string): { label: string; bg: string; fg: string } {
  return STATUS_META[status as SubscriptionStatus] ?? { label: status, bg: "#eef1f2", fg: "#54656f" };
}
