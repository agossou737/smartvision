import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MeView } from "@/api/mappers";
import { CameraListPage } from "./CameraListPage";

vi.mock("@/auth/keycloak", () => ({ getToken: async () => "token-1" }));

const camera = (id: number, name: string, is_enabled = true) => ({
  id,
  code: `CAM-${id}`,
  name,
  source_type: "RTSP",
  host: "cam.test.invalid:554",
  location: null,
  description: null,
  camera_type: null,
  width: null,
  height: null,
  fps: null,
  status: "UNKNOWN",
  status_detail: null,
  is_enabled,
  status_changed_at: null,
  created_at: "2026-12-17T08:00:00Z",
  updated_at: "2026-12-17T08:00:00Z",
});

type Call = { method: string; url: URL; body: string };

/** Stubs the API: GET /cameras answers `page`, any other request answers 204; every request is recorded. */
function stubApi(page: { items: ReturnType<typeof camera>[]; next_cursor: string | null }) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: Request) => {
      calls.push({ method: request.method, url: new URL(request.url), body: await request.text() });
      if (request.method === "GET") {
        return new Response(JSON.stringify(page), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(null, { status: 204 });
    }),
  );
  return calls;
}

const me = (canManageCameras: boolean): MeView => ({
  username: "adossou",
  displayName: "Awa Dossou",
  role: canManageCameras ? "ADMIN" : "OPERATOR",
  roleLabel: canManageCameras ? "Administrateur" : "Opérateur",
  canManageCameras,
});

function renderPage({ canManage = true, url = "/cameras" } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(["me"], me(canManage));
  const router = createMemoryRouter([{ path: "/cameras", element: <CameraListPage /> }], { initialEntries: [url] });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

const cameraListRequests = (calls: Call[]) => calls.filter((c) => c.method === "GET" && c.url.pathname === "/api/v1/cameras");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CameraListPage", () => {
  it("carries the next cursor in the URL of « Page suivante »", async () => {
    const calls = stubApi({ items: [camera(1, "Entrée nord")], next_cursor: "abc" });
    const router = renderPage();
    const next = await screen.findByRole("link", { name: "Page suivante" });
    expect(next.getAttribute("href")).toBe("/cameras?cursor=abc");
    await userEvent.click(next);
    expect(router.state.location.search).toBe("?cursor=abc");
    await waitFor(() => expect(cameraListRequests(calls).at(-1)?.url.searchParams.get("cursor")).toBe("abc"));
    expect(screen.getByRole("link", { name: "Revenir au début" }).getAttribute("href")).toBe("/cameras");
  });

  it("shows the write actions to a camera manager", async () => {
    stubApi({ items: [camera(1, "Entrée nord")], next_cursor: null });
    renderPage({ canManage: true });
    const table = await screen.findByRole("table", { name: "Liste des caméras" });
    expect(screen.getByRole("link", { name: "Ajouter une caméra" })).toBeDefined();
    expect(within(table).getByRole("button", { name: "Actions pour Entrée nord" })).toBeDefined();
  });

  it("hides the write actions from a reader", async () => {
    stubApi({ items: [camera(1, "Entrée nord")], next_cursor: null });
    renderPage({ canManage: false });
    const table = await screen.findByRole("table", { name: "Liste des caméras" });
    expect(within(table).getByRole("link", { name: "Entrée nord" })).toBeDefined();
    expect(screen.queryByRole("link", { name: "Ajouter une caméra" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Actions pour/ })).toBeNull();
  });

  it("disables a camera after the confirmation, with DELETE, then reloads the list", async () => {
    const calls = stubApi({ items: [camera(1, "Entrée nord")], next_cursor: null });
    renderPage();
    const table = await screen.findByRole("table", { name: "Liste des caméras" });
    await userEvent.click(within(table).getByRole("button", { name: "Actions pour Entrée nord" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Désactiver" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Désactiver la caméra Entrée nord ?" });
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    await userEvent.click(within(dialog).getByRole("button", { name: "Désactiver" }));
    await waitFor(() => expect(cameraListRequests(calls)).toHaveLength(2));
    const deletion = calls.find((c) => c.method === "DELETE");
    expect(deletion?.url.pathname).toBe("/api/v1/cameras/1");
    expect(deletion?.url.searchParams.has("permanent")).toBe(false);
  });

  it("re-enables a disabled camera without confirmation, with PATCH, then reloads the list", async () => {
    const calls = stubApi({ items: [camera(2, "Parking sud", false)], next_cursor: null });
    renderPage();
    const table = await screen.findByRole("table", { name: "Liste des caméras" });
    expect(within(table).getByText("Désactivée")).toBeDefined();
    await userEvent.click(within(table).getByRole("button", { name: "Actions pour Parking sud" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Réactiver" }));
    await waitFor(() => expect(cameraListRequests(calls)).toHaveLength(2));
    const patch = calls.find((c) => c.method === "PATCH");
    expect(patch?.url.pathname).toBe("/api/v1/cameras/2");
    expect(JSON.parse(patch?.body ?? "")).toEqual({ is_enabled: true });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
