import { LogOut, Menu, Moon, Sun } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, Outlet } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Toaster } from "@/components/ui/sonner";
import { primaryRole, useSession } from "@/features/auth/useSession";
import { navigationFor } from "./navigation";
import { usePreferences } from "./preferences";

function NavList({ openAlerts }: { openAlerts: number }) {
  const { t } = useTranslation();
  const { user } = useSession();
  return (
    <ul className="flex flex-col gap-1">
      {navigationFor(user.roles).map((item) => (
        <li key={item.to}>
          <NavLink
            to={item.to}
            end={item.to === "/"}
            className="flex min-h-11 items-center justify-between gap-2 rounded-md px-3 text-sm hover:bg-sidebar-accent aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-medium aria-[current=page]:text-sidebar-accent-foreground"
          >
            {t(item.labelKey)}
            {item.badge && openAlerts > 0 && (
              <Badge variant="destructive" className="font-mono">{openAlerts > 99 ? "99+" : openAlerts}</Badge>
            )}
          </NavLink>
        </li>
      ))}
    </ul>
  );
}

function SidebarFooter() {
  const { t } = useTranslation();
  const { user, logout } = useSession();
  const { theme, toggleTheme } = usePreferences();
  const role = primaryRole(user.roles);
  return (
    <div className="mt-auto flex flex-col gap-2 border-t border-sidebar-border pt-3">
      <div className="min-w-0 px-3 text-sm">
        <div className="truncate">{user.displayName}</div>
        {/* common.roles.SUPER_ADMIN, .ADMIN, .SUPERVISOR, .OPERATOR */}
        {role && <div className="text-muted-foreground">{t(`common.roles.${role}`)}</div>}
      </div>
      <div className="flex gap-1">
        <Button variant="ghost" className="min-h-11 min-w-11" onClick={toggleTheme} aria-label={t(theme === "light" ? "common.theme.to_dark" : "common.theme.to_light")}>
          {theme === "light" ? <Moon aria-hidden /> : <Sun aria-hidden />}
        </Button>
        <Button variant="ghost" className="min-h-11" onClick={logout}>
          <LogOut aria-hidden />
          {t("common.auth.logout")}
        </Button>
      </div>
    </div>
  );
}

export function AppShell({ openAlerts }: { openAlerts: number }) {
  const { t } = useTranslation();
  const theme = usePreferences((state) => state.theme);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <header className="flex items-center justify-between border-b px-4 py-2 md:hidden">
        <span className="font-heading font-semibold">{t("common.app.name")}</span>
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="ghost" className="min-h-11 min-w-11" aria-label={t("common.nav.open_menu")}>
              <Menu aria-hidden />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="flex flex-col bg-sidebar p-4 text-sidebar-foreground">
            <SheetHeader className="p-0">
              <SheetTitle>{t("common.app.name")}</SheetTitle>
            </SheetHeader>
            <nav aria-label={t("common.nav.label")} className="flex flex-1 flex-col">
              <NavList openAlerts={openAlerts} />
              <SidebarFooter />
            </nav>
          </SheetContent>
        </Sheet>
      </header>
      <nav aria-label={t("common.nav.label")} className="hidden w-sidebar shrink-0 flex-col gap-2 border-r border-sidebar-border bg-sidebar p-3 text-sidebar-foreground md:sticky md:top-0 md:flex md:h-dvh">
        <span className="px-3 pt-2 pb-4 font-heading font-semibold">{t("common.app.name")}</span>
        <NavList openAlerts={openAlerts} />
        <SidebarFooter />
      </nav>
      <main className="min-w-0 flex-1 p-4 md:p-6">
        <Outlet />
      </main>
      {/* The app has no next-themes provider; the theme comes from the stored preference. */}
      <Toaster theme={theme} />
    </div>
  );
}
