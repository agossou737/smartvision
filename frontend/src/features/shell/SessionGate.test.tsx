import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionGate } from "./SessionGate";

const kc = vi.hoisted(() => ({
  init: vi.fn(),
  updateToken: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
  clearToken: vi.fn(),
  token: "token-1",
  tokenParsed: { preferred_username: "kagbo" },
  loginRequired: true,
  onAuthLogout: (): void => {},
}));
vi.mock("keycloak-js", () => ({
  default: vi.fn(function () {
    return kc;
  }),
}));

const respond = (status: number, body: unknown) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": status < 400 ? "application/json" : "application/problem+json" },
      }),
    ),
  );

const renderGate = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SessionGate>
        <p>application</p>
      </SessionGate>
    </QueryClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  kc.init.mockResolvedValue(true);
  kc.updateToken.mockResolvedValue(false);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SessionGate", () => {
  it("says the access is not authorised when /me answers 403", async () => {
    respond(403, { type: "about:blank", title: "Forbidden", status: 403 });
    renderGate();
    expect(await screen.findByRole("heading", { level: 1, name: "Accès non autorisé" })).toBeDefined();
    expect(screen.getByText(/Le compte kagbo n'a pas accès à Smart Vision/)).toBeDefined();
    expect(screen.getByRole("button", { name: "Se déconnecter" })).toBeDefined();
  });

  it("says the access is not authorised for an account without a Smart Vision role", async () => {
    respond(200, { username: "kagbo", display_name: null, roles: ["AI_ENGINE"], camera_ids: [] });
    renderGate();
    expect(await screen.findByRole("heading", { level: 1, name: "Accès non autorisé" })).toBeDefined();
    expect(screen.queryByText("application")).toBeNull();
  });

  it("says the login service is unreachable when initAuth fails", async () => {
    kc.init.mockRejectedValue(new Error("network"));
    renderGate();
    expect(await screen.findByRole("heading", { level: 1, name: "Le service de connexion ne répond pas" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Réessayer" })).toBeDefined();
  });

  it("says the application is unreachable when /me fails with a server error", async () => {
    respond(503, { type: "about:blank", title: "Service Unavailable", status: 503 });
    renderGate();
    expect(await screen.findByRole("heading", { level: 1, name: "Smart Vision ne répond pas" })).toBeDefined();
  });

  it("says the session expired when getToken fails", async () => {
    respond(200, { username: "kagbo", display_name: null, roles: ["OPERATOR"], camera_ids: [] });
    kc.updateToken.mockImplementation(async () => {
      kc.onAuthLogout();
      throw new Error("refresh refused");
    });
    renderGate();
    expect(await screen.findByRole("heading", { level: 1, name: "Votre session a expiré" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Se reconnecter" })).toBeDefined();
  });

  it("does not expire the session when Keycloak fails transiently", async () => {
    respond(200, { username: "kagbo", display_name: null, roles: ["OPERATOR"], camera_ids: [] });
    kc.updateToken.mockRejectedValue(new Error("network"));
    renderGate();
    expect(await screen.findByRole("heading", { level: 1, name: "Smart Vision ne répond pas" })).toBeDefined();
    expect(screen.queryByText("Votre session a expiré")).toBeNull();
  });

  it("shows the application once the session is valid", async () => {
    respond(200, { username: "kagbo", display_name: null, roles: ["OPERATOR"], camera_ids: [] });
    renderGate();
    expect(await screen.findByText("application")).toBeDefined();
  });
});
