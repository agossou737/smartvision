import type { Role } from "@/features/auth/useSession";

export type NavItem = { to: string; labelKey: string; badge?: "openAlerts" };

export const canWrite = (roles: Role[]) => roles.includes("ADMIN") || roles.includes("SUPER_ADMIN");
export const isSuperAdmin = (roles: Role[]) => roles.includes("SUPER_ADMIN");

// Order and visibility from docs/architecture/ui.md section 2.
const ITEMS: (NavItem & { visible?: (roles: Role[]) => boolean })[] = [
  { to: "/", labelKey: "common.nav.dashboard" },
  { to: "/live", labelKey: "common.nav.live" },
  { to: "/cameras", labelKey: "common.nav.cameras" },
  { to: "/history", labelKey: "common.nav.history" },
  { to: "/alerts", labelKey: "common.nav.alerts", badge: "openAlerts" },
  { to: "/settings/ai", labelKey: "common.nav.ai_settings", visible: canWrite },
  { to: "/users", labelKey: "common.nav.users", visible: isSuperAdmin },
  { to: "/audit", labelKey: "common.nav.audit", visible: isSuperAdmin },
];

export function navigationFor(roles: Role[]): NavItem[] {
  return ITEMS.filter((item) => !item.visible || item.visible(roles)).map(({ visible: _visible, ...item }) => item);
}
