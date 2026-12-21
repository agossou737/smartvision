import { CameraIcon, LogOutIcon, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { NavLink, Outlet, useLocation } from "react-router";
import { useMe } from "@/api/me";
import type { Role } from "@/api/mappers";
import { logout } from "@/auth/keycloak";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/sonner";

type NavItem = { to: string; labelKey: string; icon: LucideIcon; roles: Role[] };

// Each phase declares its own entries; no greyed-out or "coming soon" entry.
const navItems: NavItem[] = [
  { to: "/cameras", labelKey: "shell.nav.cameras", icon: CameraIcon, roles: ["SUPER_ADMIN", "ADMIN", "SUPERVISOR", "OPERATOR"] },
];

/** ECR-001: sidebar (a Sheet under 768 px), header with the role spelled out, and the routed page. */
export function AppLayout() {
  const { t } = useTranslation();
  const me = useMe();
  const { pathname } = useLocation();
  const items = navItems.filter((item) => me.role !== null && item.roles.includes(me.role));
  const section = items.find((item) => pathname.startsWith(item.to));

  return (
    // the vendored sidebar writes its collapsed state to this cookie but never reads it back
    <SidebarProvider defaultOpen={!document.cookie.includes("sidebar_state=false")}>
      <a
        href="#content"
        className="fixed -top-20 left-2 z-50 inline-flex min-h-11 items-center rounded-md bg-background px-4 ring-2 ring-ring focus:top-2"
      >
        {t("shell.skip_link")}
      </a>
      <Sidebar collapsible="icon">
        <SidebarHeader className="h-14 justify-center border-b px-4 group-data-[collapsible=icon]:px-2">
          <p className="truncate text-base font-semibold group-data-[collapsible=icon]:hidden">{t("common.app_name")}</p>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <nav aria-label={t("shell.nav_label")}>
              <SidebarMenu>
                {items.map((item) => (
                  <NavEntry key={item.to} item={item} />
                ))}
              </SidebarMenu>
            </nav>
          </SidebarGroup>
        </SidebarContent>
      </Sidebar>
      {/* a flex item grows to its widest content otherwise, so a wide table would push the page sideways */}
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-10 flex h-14 items-center gap-2 border-b bg-background px-4">
          <SidebarTrigger aria-label={t("shell.toggle_menu")} className="size-11 md:size-7" />
          {section && <p className="text-sm font-medium text-muted-foreground">{t(section.labelKey)}</p>}
          {/* non-modal: a modal menu aria-hides the page while its links stay focusable (axe aria-hidden-focus) */}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="ml-auto h-auto min-h-11 gap-3 px-2 py-1">
                <span className="hidden flex-col items-end md:flex">
                  <span className="text-lg font-semibold">{me.roleLabel}</span>
                  <span className="text-sm text-muted-foreground">{me.displayName}</span>
                </span>
                <span
                  aria-hidden="true"
                  className="flex size-9 items-center justify-center rounded-full bg-secondary text-base font-semibold text-secondary-foreground md:hidden"
                >
                  {me.displayName.charAt(0).toUpperCase()}
                </span>
                <span className="sr-only md:hidden">{t("shell.user_menu", { name: me.displayName, role: me.roleLabel })}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-56">
              <DropdownMenuLabel className="flex flex-col">
                <span className="text-base font-semibold text-foreground">{me.roleLabel}</span>
                <span className="font-normal">{me.displayName}</span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="min-h-11 md:min-h-8" onSelect={() => void logout()}>
                <LogOutIcon aria-hidden="true" />
                {t("shell.logout")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>
        <div id="content" tabIndex={-1} className="flex flex-1 outline-none flex-col gap-4 p-4 md:p-6">
          <Outlet />
        </div>
      </SidebarInset>
      <Toaster theme="light" />
    </SidebarProvider>
  );
}

function NavEntry({ item }: { item: NavItem }) {
  const { t } = useTranslation();
  const { setOpenMobile } = useSidebar();
  const { pathname } = useLocation();
  const label = t(item.labelKey);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={pathname.startsWith(item.to)} tooltip={label} className="min-h-11 md:min-h-8">
        <NavLink to={item.to} onClick={() => setOpenMobile(false)}>
          <item.icon aria-hidden="true" />
          <span>{label}</span>
        </NavLink>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
