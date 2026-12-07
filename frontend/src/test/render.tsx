import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, type RouteObject } from "react-router";
import { Toaster } from "@/components/ui/sonner";
import { SessionContext, type Role } from "@/features/auth/useSession";

// Renders routes inside the providers the app mounts, signed in with the given roles.
export function renderRoutes(routes: RouteObject[], { path = "/", roles = ["OPERATOR"] as Role[] } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const session = { user: { username: "u", displayName: "U", roles }, token: async () => "test-token", logout: () => {} };
  render(
    <SessionContext value={session}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
        <Toaster />
      </QueryClientProvider>
    </SessionContext>,
  );
  return { router, queryClient };
}
