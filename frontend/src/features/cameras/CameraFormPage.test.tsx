import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { MeView } from "@/api/mappers";
import { CameraFormPage } from "./CameraFormPage";

vi.mock("@/auth/keycloak", () => ({ getToken: async () => "token-1" }));

beforeAll(() => {
  // jsdom lacks the pointer capture and scrolling APIs that the Radix Select calls
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const stored = {
  id: 7,
  code: "QA-ENTREE-NORD",
  name: "Entrée nord",
  source_type: "RTSP",
  host: "cam.test.invalid:8554",
  location: "Portail principal",
  description: null,
  camera_type: null,
  width: 1920,
  height: 1080,
  fps: "25.00",
  status: "UNKNOWN",
  status_detail: null,
  is_enabled: true,
  status_changed_at: null,
  created_at: "2026-12-17T08:00:00Z",
  updated_at: "2026-12-17T08:00:00Z",
};

type Call = { method: string; url: URL; body: string };
type Reply = { status: number; body?: unknown };

const json = ({ status, body }: Reply) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": status < 400 ? "application/json" : "application/problem+json" },
  });

/** Stubs the API: GET answers the stored camera, a write answers `write` (a promise to hold it); every request is recorded. */
function stubApi(write: Reply | Promise<Reply> = { status: 201, body: { ...stored, id: 42 } }, get: Reply = { status: 200, body: stored }) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: Request) => {
      calls.push({ method: request.method, url: new URL(request.url), body: await request.text() });
      return json(request.method === "GET" ? get : await write);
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

function renderPage(url: string, canManage = true) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(["me"], me(canManage));
  const router = createMemoryRouter(
    [
      { path: "/cameras", element: <p>liste</p> },
      { path: "/cameras/new", element: <CameraFormPage /> },
      { path: "/cameras/:id/edit", element: <CameraFormPage /> },
      { path: "/cameras/:id/live", element: <p>direct</p> },
    ],
    { initialEntries: [url] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, queryClient };
}

const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");
const sourceUrl = () => screen.getByLabelText(/adresse de la source/i);

async function chooseSourceType(name: string) {
  await userEvent.click(screen.getByRole("combobox", { name: "Type de source" }));
  await userEvent.click(await screen.findByRole("option", { name }));
}

async function fillNewCamera() {
  await userEvent.type(screen.getByLabelText("Code"), "QA-FORM-01");
  await userEvent.type(screen.getByLabelText("Nom"), "Entrée nord");
  await chooseSourceType("Caméra IP (RTSP)");
  await userEvent.type(sourceUrl(), "rtsp://viewer:pw@cam.test.invalid:554/flux1");
}

const save = () => userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

/** Everything the mutation cache keeps of the saves, as text: the typed address must not be in it (RM-007). */
const mutationCacheText = (queryClient: QueryClient) =>
  JSON.stringify(queryClient.getMutationCache().getAll().map((m) => m.state));

describe("CameraFormPage, creation", () => {
  it("masks the source address by default and « Afficher » reveals it, never as a password field", async () => {
    stubApi();
    renderPage("/cameras/new");
    // a password field would make the browser offer to save the camera credentials, or autofill them (RM-007)
    const field = sourceUrl();
    expect(field.getAttribute("type")).toBe("text");
    expect(field.getAttribute("autocomplete")).toBe("off");
    expect(field.getAttribute("data-1p-ignore")).not.toBeNull();
    expect(field.getAttribute("data-lpignore")).toBe("true");
    expect(field.classList.contains("text-security-disc")).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Afficher" }));
    expect(sourceUrl().getAttribute("type")).toBe("text");
    expect(sourceUrl().classList.contains("text-security-disc")).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Masquer" }));
    expect(sourceUrl().getAttribute("type")).toBe("text");
    expect(sourceUrl().classList.contains("text-security-disc")).toBe(true);
  });

  it("creates the camera with POST, then opens its raw live view", async () => {
    const calls = stubApi();
    const { router } = renderPage("/cameras/new");
    await fillNewCamera();
    await save();
    await waitFor(() => expect(router.state.location.pathname).toBe("/cameras/42/live"));
    expect(router.state.location.search).toBe("?stream=raw");
    const [post] = writes(calls);
    expect(post.method).toBe("POST");
    expect(post.url.pathname).toBe("/api/v1/cameras");
    expect(JSON.parse(post.body)).toEqual({
      code: "QA-FORM-01",
      name: "Entrée nord",
      location: null,
      description: null,
      source_type: "RTSP",
      source_url: "rtsp://viewer:pw@cam.test.invalid:554/flux1",
      camera_type: null,
      width: null,
      height: null,
      fps: null,
    });
  });

  it("sends one submission at a time", async () => {
    let release: (reply: Reply) => void = () => {};
    const calls = stubApi(new Promise<Reply>((resolve) => (release = resolve)));
    renderPage("/cameras/new");
    await fillNewCamera();
    await save();
    const pending = await screen.findByRole("button", { name: "Enregistrement..." });
    expect(pending.hasAttribute("disabled")).toBe(true);
    await userEvent.click(pending);
    expect(writes(calls)).toHaveLength(1);
    release({ status: 201, body: { ...stored, id: 42 } });
  });

  it("refuses an RTSP address without a host before sending anything", async () => {
    const calls = stubApi();
    renderPage("/cameras/new");
    await userEvent.type(screen.getByLabelText("Code"), "QA-FORM-01");
    await userEvent.type(screen.getByLabelText("Nom"), "Entrée nord");
    await chooseSourceType("Caméra IP (RTSP)");
    await userEvent.type(sourceUrl(), "rtsp:///flux1");
    await save();
    expect(await screen.findByText(/^L'adresse doit commencer par rtsp:\/\//)).toBeDefined();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("alert", { name: "Corrigez les champs suivants" })));
    expect(writes(calls)).toHaveLength(0);
  });

  it("puts a 409 under the code and empties the address", async () => {
    stubApi({ status: 409, body: { type: "about:blank", title: "Conflict", status: 409, detail: "camera code QA-FORM-01 already exists" } });
    renderPage("/cameras/new");
    await fillNewCamera();
    await save();
    expect(await screen.findByText("Ce code est déjà utilisé par une autre caméra.")).toBeDefined();
    expect(screen.getByLabelText("Code").getAttribute("aria-invalid")).toBe("true");
    expect(sourceUrl()).toHaveProperty("value", "");
    expect(screen.queryByText(/already exists/)).toBeNull();
  });

  it("puts a 422 under the field named by errors[].field", async () => {
    stubApi({
      status: 422,
      body: {
        type: "about:blank",
        title: "Unprocessable Content",
        status: 422,
        errors: [{ field: "body.name", rule: "string_too_long", message: "String should have at most 120 characters" }],
      },
    });
    renderPage("/cameras/new");
    await fillNewCamera();
    await save();
    expect(await screen.findByText("Le nom ne doit pas dépasser 120 caractères.")).toBeDefined();
    expect(screen.getByLabelText("Nom").getAttribute("aria-invalid")).toBe("true");
  });

  it("keeps no typed address in the mutation cache after a refused save, the page still open", async () => {
    stubApi({ status: 409, body: { type: "about:blank", title: "Conflict", status: 409 } });
    const { queryClient } = renderPage("/cameras/new");
    await fillNewCamera();
    await save();
    await screen.findByText("Ce code est déjà utilisé par une autre caméra.");
    // the cache drops a finished mutation on a 0 ms timer, hence waitFor
    await waitFor(() => expect(mutationCacheText(queryClient)).not.toContain("viewer:pw"));
  });

  it("keeps no typed address in the mutation cache after a successful save", async () => {
    stubApi();
    const { router, queryClient } = renderPage("/cameras/new");
    await fillNewCamera();
    await save();
    await waitFor(() => expect(router.state.location.pathname).toBe("/cameras/42/live"));
    // the cache drops a finished mutation on a 0 ms timer, hence waitFor
    await waitFor(() => expect(mutationCacheText(queryClient)).not.toContain("viewer:pw"));
  });

  it("tells a reader that the action is for administrators", () => {
    stubApi();
    renderPage("/cameras/new", false);
    expect(screen.getByRole("heading", { name: "Action réservée aux administrateurs" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Enregistrer" })).toBeNull();
  });
});

describe("CameraFormPage, edit", () => {
  it("shows the current host, never the address, and keeps the code read-only", async () => {
    stubApi({ status: 200, body: stored });
    renderPage("/cameras/7/edit");
    expect(await screen.findByRole("heading", { level: 1, name: "Modifier la caméra Entrée nord" })).toBeDefined();
    expect(screen.getByText("cam.test.invalid:8554")).toBeDefined();
    expect(screen.getByText("QA-ENTREE-NORD")).toBeDefined();
    expect(screen.queryByLabelText("Code")).toBeNull();
    expect(sourceUrl()).toHaveProperty("value", "");
  });

  it("sends only the changed fields, without source_url when the address is left empty, then returns to the list", async () => {
    const calls = stubApi({ status: 200, body: stored });
    const { router } = renderPage("/cameras/7/edit");
    const name = await screen.findByLabelText("Nom");
    await userEvent.clear(name);
    await userEvent.type(name, "Entrée nord, portail");
    await save();
    await waitFor(() => expect(router.state.location.pathname).toBe("/cameras"));
    const [patch] = writes(calls);
    expect(patch.method).toBe("PATCH");
    expect(patch.url.pathname).toBe("/api/v1/cameras/7");
    expect(JSON.parse(patch.body)).toEqual({ name: "Entrée nord, portail" });
  });

  it("refuses a change of source type without a new address, before sending anything", async () => {
    const calls = stubApi({ status: 200, body: stored });
    renderPage("/cameras/7/edit");
    await screen.findByRole("heading", { level: 1, name: "Modifier la caméra Entrée nord" });
    await chooseSourceType("Fichier vidéo");
    await save();
    expect(await screen.findByText("Saisissez la nouvelle adresse : elle est obligatoire quand le type de source change.")).toBeDefined();
    expect(writes(calls)).toHaveLength(0);
  });

  it("shows « Caméra introuvable » when the camera is not granted or does not exist", async () => {
    stubApi(undefined, { status: 404, body: { type: "about:blank", title: "Not Found", status: 404 } });
    renderPage("/cameras/99/edit");
    expect(await screen.findByRole("heading", { name: "Caméra introuvable" })).toBeDefined();
  });
});
