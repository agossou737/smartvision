import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";
import { retryUnlessRefused } from "@/api/problems";
import { router } from "@/app/router";
import { AuthProvider } from "@/features/auth/AuthProvider";
import { LiveProvider } from "@/features/live-state/LiveProvider";
import "@/i18n";
import "./index.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: retryUnlessRefused } } });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <LiveProvider>
          <RouterProvider router={router} />
        </LiveProvider>
      </QueryClientProvider>
    </AuthProvider>
  </StrictMode>,
);
