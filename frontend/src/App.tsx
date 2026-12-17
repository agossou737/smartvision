import { createBrowserRouter, Navigate } from "react-router";
import { RouterProvider } from "react-router/dom";
import { CameraListPage } from "@/features/cameras/CameraListPage";
import { AppLayout } from "@/features/shell/AppLayout";
import { NotFoundPage } from "@/features/shell/NotFoundPage";
import { RouteErrorBoundary } from "@/features/shell/RouteErrorBoundary";
import { SessionGate } from "@/features/shell/SessionGate";

const router = createBrowserRouter([
  {
    element: <AppLayout />,
    errorElement: <RouteErrorBoundary />,
    children: [
      { index: true, element: <Navigate to="/cameras" replace /> },
      { path: "cameras", element: <CameraListPage />, errorElement: <RouteErrorBoundary /> },
      { path: "*", element: <NotFoundPage />, errorElement: <RouteErrorBoundary /> },
    ],
  },
]);

export function App() {
  return (
    <SessionGate>
      <RouterProvider router={router} />
    </SessionGate>
  );
}
