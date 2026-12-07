// Professional post themes for the AI content plan (GBP) and AI Studio.
// Keys must match backend GbpAiService::THEMES.
export type PostTheme = { key: string; label: string; icon: string };

export const POST_THEMES: PostTheme[] = [
  { key: "", label: "Auto (smart mix)", icon: "✨" },
  { key: "PROMO", label: "Promotion / Offer", icon: "🏷️" },
  { key: "NEW", label: "New launch", icon: "🚀" },
  { key: "SEASONAL", label: "Festival / Seasonal", icon: "🎉" },
  { key: "TESTIMONIAL", label: "Testimonial / Trust", icon: "⭐" },
  { key: "SERVICE", label: "Service highlight", icon: "💼" },
  { key: "TIP", label: "Tip / Educational", icon: "💡" },
  { key: "ANNOUNCEMENT", label: "Announcement", icon: "📣" },
  { key: "EVENT", label: "Event", icon: "📅" },
];
