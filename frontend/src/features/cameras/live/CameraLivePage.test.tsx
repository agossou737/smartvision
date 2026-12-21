import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeView } from "@/api/mappers";
import { FakePeer } from "@/test-fakes";
import { CameraLivePage } from "./CameraLivePage";

vi.mock("@/auth/keycloak", () => ({ getToken: async () => "token-1" }));

const camera = {
  id: 7,
  code: "QA-ENTREE-NORD",
  name: "Entrée nord",
  source_type: "FILE",
  host: null,
  location: "Portail principal",
  description: null,
  camera_type: null,
  width: null,
  height: null,
  fps: null,
  status: "UNKNOWN",
  status_detail: null,
  is_enabled: true,
  status_changed_at: null,
  created_at: "2026-12-17T08:00:00Z",
  updated_at: "2026-12-17T08:00:00Z",
};

type Call = { method: string; url: string; headers: Headers };

/** Stubs the API and MediaMTX: GET answers the camera, every WHEP request answers 404 (nothing published). */
function stubNetwork(stored: object = camera, status = 200) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      calls.push({ method: request.method, url: request.url, headers: request.headers });
      if (request.url.endsWith("/whep")) return new Response(null, { status: 404 });
      return new Response(JSON.stringify(stored), { status, headers: { "content-type": "application/json" } });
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

function renderPage(url: string, canManage = false) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(["me"], me(canManage));
  const router = createMemoryRouter(
    [
      { path: "/cameras", element: <p>liste</p> },
      { path: "/cameras/:id/live", element: <CameraLivePage /> },
    ],
    { initialEntries: [url] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

/** WHEP refuses every read; the camera detail answers `first`, then `after` (the camera disabled or revoked meanwhile). */
function stubRefusedRead(after: { body: object; status: number }) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      calls.push({ method: request.method, url: request.url, headers: request.headers });
      if (request.url.endsWith("/whep")) return new Response(null, { status: 401 });
      const { body, status } = calls.length === 1 ? { body: camera, status: 200 } : after;
      const type = status === 200 ? "application/json" : "application/problem+json";
      return new Response(JSON.stringify(body), { status, headers: { "content-type": type } });
    }),
  );
  return calls;
}

const whepCalls = (calls: Call[]) => calls.filter((c) => c.url.endsWith("/whep"));
const aiText = "Annoté, jusqu'à 10 images par seconde : boîtes, numéros et états des véhicules à la cadence d'analyse.";
const rawText = "Brut, cadence d'origine de la caméra, sans annotation.";

beforeEach(() => {
  FakePeer.instances = [];
  vi.stubGlobal("RTCPeerConnection", FakePeer);
});

afterEach(() => {
  vi.unstubAllGlobals();
  // jsdom has no Fullscreen API: drop the stubs some tests define
  Reflect.deleteProperty(document, "fullscreenEnabled");
  Reflect.deleteProperty(HTMLElement.prototype, "requestFullscreen");
});

describe("CameraLivePage", () => {
  it("never calls WHEP for a disabled camera", async () => {
    const calls = stubNetwork({ ...camera, is_enabled: false });
    renderPage("/cameras/7/live", true);
    expect(await screen.findByRole("heading", { level: 2, name: "Caméra désactivée" })).toBeTruthy();
    expect(screen.getByText("Vous pouvez la réactiver depuis la liste des caméras.")).toBeTruthy();
    // give a connection attempt the time to start, if there were one
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(whepCalls(calls)).toEqual([]);
    expect(FakePeer.instances).toEqual([]);
  });

  it("reads the annotated stream by default, with the token in the header only and the ui.md mode text", async () => {
    const calls = stubNetwork();
    renderPage("/cameras/7/live");
    expect(await screen.findByRole("heading", { level: 1, name: "Entrée nord" })).toBeTruthy();
    expect(await screen.findByRole("heading", { level: 2, name: "Flux indisponible" })).toBeTruthy();
    expect(screen.getByText("Le moteur d'analyse ne publie pas ce flux pour le moment. Le flux brut est peut-être disponible.")).toBeTruthy();
    expect(screen.getByText(aiText)).toBeTruthy();
    const [whep] = whepCalls(calls);
    expect(whep.url).toBe("http://127.0.0.1:8889/cam_7_ai/whep");
    expect(whep.headers.get("Authorization")).toBe("Bearer token-1");
    expect(whep.url).not.toContain("token");
  });

  it("switching to « Brut » reads the raw path and updates ?stream=", async () => {
    const calls = stubNetwork();
    const router = renderPage("/cameras/7/live?stream=ai");
    await screen.findByRole("heading", { level: 2, name: "Flux indisponible" });
    await userEvent.click(screen.getByRole("radio", { name: "Brut" }));
    await waitFor(() => expect(router.state.location.search).toBe("?stream=raw"));
    await waitFor(() => expect(whepCalls(calls).at(-1)?.url).toBe("http://127.0.0.1:8889/cam_7/whep"));
    expect(screen.getByText(rawText)).toBeTruthy();
    expect(await screen.findByText("La caméra ne transmet pas d'image pour le moment. Vérifiez qu'elle est allumée et joignable.")).toBeTruthy();
    expect(screen.queryByText(aiText)).toBeNull();
  });

  it("« Voir le flux brut » switches an unavailable annotated stream to raw", async () => {
    stubNetwork();
    const router = renderPage("/cameras/7/live");
    await userEvent.click(await screen.findByRole("button", { name: "Voir le flux brut" }));
    await waitFor(() => expect(router.state.location.search).toBe("?stream=raw"));
  });

  it("shows « Caméra introuvable » for a camera that does not exist or is not granted", async () => {
    const calls = stubNetwork({ type: "about:blank", title: "Not Found", status: 404 }, 404);
    renderPage("/cameras/7/live");
    expect(await screen.findByRole("heading", { level: 1, name: "Caméra introuvable" })).toBeTruthy();
    expect(whepCalls(calls)).toEqual([]);
  });

  it("rechecks the camera after a refused read and shows « Caméra désactivée » when it was disabled meanwhile", async () => {
    const calls = stubRefusedRead({ body: { ...camera, is_enabled: false }, status: 200 });
    renderPage("/cameras/7/live");
    expect(await screen.findByRole("heading", { level: 2, name: "Caméra désactivée" })).toBeTruthy();
    expect(screen.queryByText("Accès au flux refusé")).toBeNull();
    expect(calls.filter((c) => c.url.endsWith("/api/v1/cameras/7"))).toHaveLength(2);
  });

  it("rechecks the camera after a refused read and shows « Caméra introuvable » when it was revoked meanwhile", async () => {
    stubRefusedRead({ body: { type: "about:blank", title: "Not Found", status: 404 }, status: 404 });
    renderPage("/cameras/7/live");
    expect(await screen.findByRole("heading", { level: 1, name: "Caméra introuvable" })).toBeTruthy();
  });

  it("says « Accès au flux refusé » in an alert of its own, outside the status region", async () => {
    stubRefusedRead({ body: camera, status: 200 });
    renderPage("/cameras/7/live");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Accès au flux refusé");
    expect(alert.closest('[role="status"]')).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("hides « Plein écran » where the browser offers no full screen", async () => {
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: false });
    stubNetwork();
    renderPage("/cameras/7/live");
    await screen.findByRole("heading", { level: 2, name: "Flux indisponible" });
    expect(screen.queryByRole("button", { name: "Plein écran" })).toBeNull();
  });

  it("handles a refused full screen request and keeps the button usable", async () => {
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: true });
    // a plain function: vi.fn would itself handle the returned rejection by tracking its result
    let requests = 0;
    const request = () => {
      requests += 1;
      return Promise.reject(new TypeError("Permissions check failed"));
    };
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", { configurable: true, value: request });
    stubNetwork();
    renderPage("/cameras/7/live");
    const button = await screen.findByRole("button", { name: "Plein écran" });
    await userEvent.click(button);
    await userEvent.click(button);
    // an unhandled rejection here makes the Vitest run exit 1
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(requests).toBe(2);
    expect(screen.getByRole("button", { name: "Plein écran" })).toBe(button);
  });

  it("offers « Modifier la caméra » to camera managers only", async () => {
    stubNetwork();
    renderPage("/cameras/7/live", true);
    expect(await screen.findByRole("link", { name: "Modifier la caméra" })).toBeTruthy();
  });
});
