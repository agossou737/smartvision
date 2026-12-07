import { createBrowserRouter, type RouteObject } from "react-router";
import { RouteError } from "@/components/RouteError";
import { useOpenAlertsCount } from "@/features/alerts/useOpenAlertsCount";
import { AppShell } from "./AppShell";

function Shell() {
  return <AppShell openAlerts={useOpenAlertsCount()} />;
}

// Each feature task adds its lazy screens here, each with its own error boundary.
export const screens: RouteObject[] = [];

export const router = createBrowserRouter([
  { path: "/", element: <Shell />, errorElement: <RouteError />, children: [...screens, { path: "*", errorElement: <RouteError />, loader: () => { throw new Response(null, { status: 404 }); } }] },
]);
