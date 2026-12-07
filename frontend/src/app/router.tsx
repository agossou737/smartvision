import { createBrowserRouter, type RouteObject } from "react-router";
import { PageLoading } from "@/components/PageLoading";
import { RouteError } from "@/components/RouteError";
import { useOpenAlertsCount } from "@/features/alerts/useOpenAlertsCount";
import { AppShell } from "./AppShell";
import { RequireRole } from "./RequireRole";

function Shell() {
  return <AppShell openAlerts={useOpenAlertsCount()} />;
}

// Each feature task adds its lazy screens here, each with its own error boundary.
export const screens: RouteObject[] = [
  { index: true, errorElement: <RouteError />, lazy: () => import("@/features/dashboard/DashboardPage").then((m) => ({ Component: m.DashboardPage })) },
  { path: "live", errorElement: <RouteError />, lazy: () => import("@/features/live/LivePage").then((m) => ({ Component: m.LivePage })) },
  { path: "live/:cameraId", errorElement: <RouteError />, lazy: () => import("@/features/live/LivePage").then((m) => ({ Component: m.LivePage })) },
  { path: "history", errorElement: <RouteError />, lazy: () => import("@/features/history/HistoryPage").then((m) => ({ Component: m.HistoryPage })) },
  { path: "history/:sessionId", errorElement: <RouteError />, lazy: () => import("@/features/history/SessionDetail").then((m) => ({ Component: m.SessionDetail })) },
  { path: "alerts", errorElement: <RouteError />, lazy: () => import("@/features/alerts/AlertsPage").then((m) => ({ Component: m.AlertsPage })) },
  { path: "alerts/:alertId", errorElement: <RouteError />, lazy: () => import("@/features/alerts/AlertDetail").then((m) => ({ Component: m.AlertDetail })) },
  // Reading the AI configuration is open to every role; the page itself locks editing.
  { path: "settings/ai", errorElement: <RouteError />, lazy: () => import("@/features/ai-settings/AiSettingsPage").then((m) => ({ Component: m.AiSettingsPage })) },
  { path: "cameras/:cameraId/ai", errorElement: <RouteError />, lazy: () => import("@/features/ai-settings/AiSettingsPage").then((m) => ({ Component: m.AiSettingsPage })) },
  { path: "cameras", errorElement: <RouteError />, lazy: () => import("@/features/cameras/CamerasPage").then((m) => ({ Component: m.CamerasPage })) },
  {
    element: <RequireRole />,
    errorElement: <RouteError />,
    children: [
      { path: "cameras/new", lazy: () => import("@/features/cameras/CameraForm").then((m) => ({ Component: m.CameraForm })) },
      { path: "cameras/:cameraId", lazy: () => import("@/features/cameras/CameraForm").then((m) => ({ Component: m.CameraForm })) },
      { path: "cameras/:cameraId/zones", lazy: () => import("@/features/zones/ZonesPage").then((m) => ({ Component: m.ZonesPage })) },
    ],
  },
  {
    element: <RequireRole superAdmin />,
    errorElement: <RouteError />,
    children: [
      { path: "users", lazy: () => import("@/features/users/UsersPage").then((m) => ({ Component: m.UsersPage })) },
      { path: "audit", lazy: () => import("@/features/users/AuditPage").then((m) => ({ Component: m.AuditPage })) },
    ],
  },
];

export const router = createBrowserRouter([
  { path: "/", element: <Shell />, errorElement: <RouteError />, hydrateFallbackElement: <PageLoading />, children: [...screens, { path: "*", errorElement: <RouteError />, loader: () => { throw new Response(null, { status: 404 }); } }] },
]);
