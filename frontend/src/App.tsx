import { createBrowserRouter, Navigate } from "react-router";
import { RouterProvider } from "react-router/dom";
import { CameraFormPage } from "@/features/cameras/CameraFormPage";
import { CameraListPage } from "@/features/cameras/CameraListPage";
import { CameraLivePage } from "@/features/cameras/live/CameraLivePage";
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
      { path: "cameras/new", element: <CameraFormPage />, errorElement: <RouteErrorBoundary /> },
      { path: "cameras/:id/edit", element: <CameraFormPage />, errorElement: <RouteErrorBoundary /> },
      { path: "cameras/:id/live", element: <CameraLivePage />, errorElement: <RouteErrorBoundary /> },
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
