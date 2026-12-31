"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter, usePathname } from "next/navigation";
import Link from "next/link";
import { api, ApiError, User, ClientNotification } from "@/lib/api";
import { getToken, clearToken, isImpersonating, stopImpersonation } from "@/lib/auth";
import { COMMON_NAV, ACCOUNT_NAV, SUPER_ADMIN_NAV, BDM_NAV, visibleItems, groupForPath, NavItem } from "@/lib/nav";
import { UserContext } from "@/lib/user-context";
import { Preloader } from "@/components/Preloader";
import { SubscribeBanner, UpgradeModal } from "@/components/PlanGate";
import { DialogHost } from "@/components/DialogHost";
import { AssistantWidget } from "@/components/AssistantWidget";
import { SetupGuide } from "@/components/SetupGuide";

const ROLE_LABELS: Record<string, string> = {
  "super-admin": "Super Admin",
  "tenant-owner": "Admin",
  "agent": "Agent",
  "manager": "Admin",
  "user": "Agent",
};
function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

function CreditsChip() {
  const [balance, setBalance] = useState<number | null>(null);
  useEffect(() => {
    const t = getToken();
    if (!t) return;
    api.credits.get(t).then((c) => setBalance(c.balance)).catch(() => {});
  }, []);
  if (balance === null) return null;
  const low = balance < 20;
  return (
    <Link href="/billing" title="AI credits — click to top up" data-tour="credits" style={{
      display: "inline-flex", alignItems: "center", gap: 6, textDecoration: "none",
      padding: "7px 12px", borderRadius: 10, fontSize: 13, fontWeight: 700,
      color: low ? "#c53030" : "var(--accent-dark)", background: low ? "#fdecec" : "#eef0ff",
      border: `1px solid ${low ? "#f6cccc" : "#dde1ff"}`,
    }}>
      <span>⚡</span>{balance.toLocaleString("en-IN")}<span style={{ fontWeight: 500, opacity: .7 }}>credits</span>
    </Link>
  );
}

function TopBar({ user, onMenuToggle }: { user: User; onMenuToggle: () => void }) {
  const [dark, setDark] = useState(false);
  const [fs, setFs] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const isSuper = !!user.is_super_admin;
  const [notifs, setNotifs] = useState<(ClientNotification & { client?: string | null })[]>([]);
  const [unread, setUnread] = useState(0);

  const loadNotifs = useCallback(() => {
    const t = getToken();
    if (!t) return;
    const p = isSuper ? api.admin.notifications(t) : api.billing.notifications(t);
    p.then((r) => { setNotifs(r.notifications); setUnread(r.unread); }).catch(() => {});
  }, [isSuper]);

  useEffect(() => {
    // Super admin reads nothing while impersonating a client (client token is live).
    loadNotifs();
    const id = setInterval(loadNotifs, 60000);
    return () => clearInterval(id);
  }, [loadNotifs]);

  function markRead(n: ClientNotification) {
    if (n.read) return;
    const t = getToken();
    if (!t) return;
    setNotifs((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
    setUnread((u) => Math.max(0, u - 1));
    (isSuper ? api.admin.readNotification(t, n.id) : api.billing.readNotification(t, n.id)).catch(() => {});
  }

  function markAll() {
    const t = getToken();
    if (!t) return;
    setNotifs((prev) => prev.map((x) => ({ ...x, read: true })));
    setUnread(0);
    (isSuper ? api.admin.readAllNotifications(t) : api.billing.readAllNotifications(t)).catch(() => {});
  }

  useEffect(() => {
    let saved: string | null = null;
    try { saved = localStorage.getItem("theme"); } catch {}
    const isDark = saved === "dark";
    setDark(isDark);
    document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
    const onFs = () => setFs(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.setAttribute("data-theme", next ? "dark" : "light");
    try { localStorage.setItem("theme", next ? "dark" : "light"); } catch {}
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen().catch(() => {});
  }

  const initials = user.name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();

  return (
    <div className="appbar">
      <button className="menu-toggle" onClick={onMenuToggle} aria-label="Toggle menu">☰</button>
      <div className="appbar-title">{user.tenant?.company_name ?? user.tenant?.name ?? "Eydia.ai"}</div>
      <div className="appbar-actions">
        <CreditsChip />
        <AssistantWidget />
        <div style={{ position: "relative" }}>
          <button className="appbar-btn" title="Notifications" onClick={() => { setNotifOpen((v) => !v); if (!notifOpen) loadNotifs(); }}>
            🔔
            {unread > 0 && (
              <span style={{ position: "absolute", top: 2, right: 2, minWidth: 16, height: 16, padding: "0 4px", borderRadius: 999, background: "#e53935", color: "#fff", fontSize: 10, fontWeight: 700, display: "inline-flex", alignItems: "center", justifyContent: "center", lineHeight: 1 }}>
                {unread > 9 ? "9+" : unread}
              </span>
            )}
          </button>
          {notifOpen && (
            <div className="appbar-pop" onMouseLeave={() => setNotifOpen(false)} style={{ width: 340, maxHeight: 440, overflowY: "auto" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>Notifications</div>
                {unread > 0 && <button className="btn-mini" onClick={markAll} style={{ fontSize: 11 }}>Mark all read</button>}
              </div>
              {notifs.length === 0 ? (
                <div className="muted" style={{ fontSize: 13 }}>You&apos;re all caught up — no new notifications.</div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  {notifs.map((n) => (
                    <div
                      key={n.id}
                      onClick={() => markRead(n)}
                      style={{
                        padding: "9px 10px", borderRadius: 8, cursor: "pointer",
                        background: n.read ? "transparent" : "#eef4ff",
                        borderLeft: n.read ? "3px solid transparent" : "3px solid #1877f2",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        {!n.read && <span style={{ width: 7, height: 7, borderRadius: 999, background: "#1877f2", flex: "none" }} />}
                        <div style={{ fontWeight: 600, fontSize: 13 }}>{n.title}</div>
                      </div>
                      <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{n.body}</div>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 6 }}>
                        <span className="muted" style={{ fontSize: 11 }}>
                          {n.created_at ? new Date(n.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}
                        </span>
                        {isSuper
                          ? <Link href="/subscriptions" className="btn-mini" style={{ fontSize: 11 }} onClick={() => setNotifOpen(false)}>View client</Link>
                          : (n.event !== "renewed" && <Link href="/billing" className="btn-mini" style={{ fontSize: 11 }} onClick={() => setNotifOpen(false)}>Renew now</Link>)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <button className="appbar-btn" title={dark ? "Light mode" : "Dark mode"} onClick={toggleTheme}>{dark ? "☀️" : "🌙"}</button>
        <button className="appbar-btn" title={fs ? "Exit full screen" : "Full screen"} onClick={toggleFullscreen}>{fs ? "🡼" : "⛶"}</button>
        <Link href="/profile" className="appbar-user" title="View &amp; edit your profile" style={{ textDecoration: "none", color: "inherit" }}>
          <div className="appbar-avatar" style={{ overflow: "hidden", padding: 0 }}>
            {user.avatar_url
              ? <img src={user.avatar_url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
              : initials}
          </div>
          <div style={{ lineHeight: 1.1 }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>{user.name}</div>
            <div className="muted" style={{ fontSize: 11 }}>{user.roles?.[0] ? roleLabel(user.roles[0]) : ""}</div>
          </div>
        </Link>
      </div>
    </div>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [impersonating, setImpersonating] = useState(false);

  useEffect(() => { setImpersonating(isImpersonating()); }, []);

  function exitImpersonation() {
    stopImpersonation();
    window.location.href = "/companies"; // hard reload so /auth/me is the admin again
  }

  useEffect(() => {
    const token = getToken();
    if (!token) {
      router.replace("/login");
      return;
    }
    api
      .me(token)
      .then((data) => {
        setUser(data.user);
        // If the current account is the SUPER ADMIN themselves, we are NOT viewing
        // a client — clear any leftover impersonation backup so the "viewing as"
        // banner never appears on the admin's (or a client's) own dashboard.
        if (data.user.is_super_admin && isImpersonating()) {
          stopImpersonation();
          setImpersonating(false);
        }
      })
      .catch((err) => {
        const e = err as ApiError;
        if (e.status === 401) {
          clearToken();
          router.replace("/login");
        } else {
          setError(e.message);
        }
      });
  }, [router]);

  // A platform BDM only has the lead desk — keep them out of tenant/app pages.
  useEffect(() => {
    if (user?.is_bdm && !pathname.startsWith("/bdm") && pathname !== "/profile") {
      router.replace("/bdm");
    }
  }, [user, pathname, router]);

  function refreshUser() {
    const token = getToken();
    if (!token) return;
    api.me(token).then((data) => setUser(data.user)).catch(() => {});
  }

  function logout() {
    clearToken();
    router.replace("/login");
  }

  if (error) return <div className="center-screen">Error: {error}</div>;
  if (!user) return <Preloader label="Loading your workspace…" />;

  const hasActivePlan = user.is_super_admin || user.is_bdm ||
    user.subscription?.status === "active" ||
    user.subscription?.status === "trialing";

  const isExpired = user.subscription?.status === "expired";

  // Freemium: never block the shell. A tenant with no plan (or an expired one)
  // can log in, connect their accounts and explore every dashboard; attempting a
  // PAID action prompts an upgrade (handled globally by <UpgradeModal/>).

  return (
    <UserContext.Provider value={user}>
      <div className="shell">
        {sidebarOpen && <div className="sidebar-overlay" onClick={() => setSidebarOpen(false)} />}
        <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
          <div className="logo" style={{ margin: "-20px -14px 14px", padding: "20px 14px 16px", display: "flex", justifyContent: "center", borderBottom: "1px solid var(--border)" }}>
            <img src="/eydia-logo.png" alt="Eydia.ai Automate · Engage · Grow" style={{ width: "100%", maxWidth: 150, height: "auto", display: "block" }} />
          </div>
          <nav data-tour="sidebar">
            {(() => {
              const renderLink = (item: NavItem) => {
                const active = pathname === item.href || pathname.startsWith(item.href + "/");
                return (
                  <Link key={item.href} href={item.href} className={active ? "active" : ""} onClick={() => setSidebarOpen(false)}>
                    <span className="nav-ic">{item.icon}</span>
                    {item.label}
                  </Link>
                );
              };

              if (user.is_super_admin) {
                return SUPER_ADMIN_NAV.map(renderLink);
              }

              if (user.is_bdm) {
                return BDM_NAV.map(renderLink);
              }

              const group = groupForPath(pathname);
              const groupItems = group ? visibleItems(group.items, user) : [];
              return (
                <>
                  {visibleItems(COMMON_NAV, user).map(renderLink)}
                  {group && groupItems.length > 0 && (
                    <>
                      <Link href="/dashboard" className="nav-back" onClick={() => setSidebarOpen(false)}>← Dashboards</Link>
                      <div className="nav-group-label"><span>{group.icon}</span> {group.label}</div>
                      {groupItems.map(renderLink)}
                      <div className="nav-divider" />
                    </>
                  )}
                  {visibleItems(ACCOUNT_NAV, user).map(renderLink)}
                </>
              );
            })()}
          </nav>
          {/* The "More Plans" upsell now lives only on the Billing page itself
              (as a card beside the current plan), not in the sidebar/top bar. */}
          <div style={{ marginTop: 24, paddingTop: 16, borderTop: "1px solid var(--border)" }}>
            <div className="side-user" data-tour="profile">
              <div className="side-avatar">
                {(user.name || "?").split(" ").map((s) => s[0]).slice(0, 2).join("").toUpperCase()}
              </div>
              <div className="side-user-meta">
                <div className="side-user-name">
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{user.name}</span>
                  {user.roles?.[0] && <span className="side-role">{roleLabel(user.roles[0])}</span>}
                </div>
                <div className="side-user-email">{user.email}</div>
              </div>
            </div>
            <button className="side-logout" onClick={logout}>Log out</button>
            <div style={{ marginTop: 14, fontSize: 11, color: "var(--muted)", lineHeight: 1.5 }}>
              © {new Date().getFullYear()} Eydia.ai · Automate · Engage · Grow
            </div>
          </div>
        </aside>
        <main className="main">
          <TopBar user={user} onMenuToggle={() => setSidebarOpen((v) => !v)} />
          {impersonating && !user.is_super_admin && (
            <div style={{ background: "#2b2b8f", color: "#fff", padding: "9px 18px", fontSize: 14, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <span>👁 Viewing <strong>{user.tenant?.company_name ?? user.tenant?.name ?? "this client"}</strong>&apos;s dashboard as admin.</span>
              <button onClick={exitImpersonation} className="btn" style={{ fontSize: 13, padding: "5px 16px", background: "#fff", color: "#2b2b8f", whiteSpace: "nowrap" }}>Exit to admin</button>
            </div>
          )}
          {!hasActivePlan && !impersonating && !user.is_super_admin && !user.is_bdm && <SubscribeBanner expired={isExpired} />}
          <div className="main-content">
            {children}
          </div>
        </main>
        <UpgradeModal />
        {/* First-time setup walkthrough. Each customer is guided through the ONE
            product they registered for — Google Business Profile (connect → sync
            → choose a location → sync profile) or WhatsApp (connect → register) —
            never both. Free/no-plan users fall back to the free GBP flow. */}
        {!user.is_super_admin && !user.is_bdm && !impersonating && (
          <SetupGuide
            planFeatures={user.plan_features}
            accountKey={user.id}
            enabled
          />
        )}
        <DialogHost />
      </div>
    </UserContext.Provider>
  );
}
