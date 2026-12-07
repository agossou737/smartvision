import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, expect, test } from "vitest";
import { camera } from "@/features/cameras/fixtures";
import { renderRoutes } from "@/test/render";
import { server } from "@/test/server";
import { AiSettingsPage } from "./AiSettingsPage";
import { effective } from "./fixtures";

const routes = [{ path: "/settings/ai", element: <AiSettingsPage /> }, { path: "/cameras/:cameraId/ai", element: <AiSettingsPage /> }];
let current = effective();
let sent: Record<string, unknown> | undefined;

beforeEach(() => {
  current = effective();
  sent = undefined;
  server.use(
    http.get("*/api/v1/cameras", () => HttpResponse.json({ items: [camera()], next_cursor: null })),
    http.get("*/api/v1/ai-configuration", () => HttpResponse.json(current)),
    http.get("*/api/v1/cameras/3/ai-configuration", () => HttpResponse.json(current)),
    http.get("*/api/v1/cameras/3/ai-configuration/history", () => HttpResponse.json([])),
    http.put("*/api/v1/cameras/3/ai-configuration", async ({ request }) => {
      sent = (await request.json()) as Record<string, unknown>;
      current = effective({ ...sent, source: "camera", version: 3 });
      return HttpResponse.json({ ...sent, id: 9, camera_id: 3, version: 3, is_current: true, created_at: "2026-12-07T10:00:00Z" });
    }),
  );
});

async function replace(label: string, value: string) {
  const input = await screen.findByLabelText(label);
  await userEvent.clear(input);
  await userEvent.type(input, value);
  await userEvent.tab();
}

test("a still speed above the move speed is refused under still speed", async () => {
  renderRoutes(routes, { path: "/cameras/3/ai", roles: ["ADMIN"] });
  await replace("Vitesse d'immobilité", "0.3");
  await userEvent.click(screen.getByRole("button", { name: "Enregistrer la configuration" }));
  expect(await screen.findByText("Doit rester sous la vitesse de déplacement.")).toBeInTheDocument();
  expect(screen.getByLabelText("Vitesse d'immobilité")).toHaveAttribute("aria-invalid", "true");
  expect(sent).toBeUndefined();
});

test("an image size that is not a multiple of 32 is refused", async () => {
  renderRoutes(routes, { path: "/cameras/3/ai", roles: ["ADMIN"] });
  await replace("Taille d'image", "650");
  expect(await screen.findByText("Entre 320 et 1920, multiple de 32.")).toBeInTheDocument();
});

test("saving sends the whole configuration and shows the new version", async () => {
  renderRoutes(routes, { path: "/cameras/3/ai", roles: ["ADMIN"] });
  await replace("Seuil de confiance", "0,5");
  await userEvent.click(screen.getByRole("button", { name: "Enregistrer la configuration" }));
  expect(await screen.findByText(/Version 3/)).toBeInTheDocument();
  expect(sent).toEqual({ ...effective(), detection: { ...effective().detection, confidence: 0.5 }, source: undefined, version: undefined });
});

test("an operator gets a read-only view", async () => {
  renderRoutes(routes, { path: "/cameras/3/ai" });
  expect(await screen.findByLabelText("Seuil de confiance")).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Enregistrer la configuration" })).not.toBeInTheDocument();
});

test("an admin reads the global configuration without editing it", async () => {
  renderRoutes(routes, { path: "/settings/ai", roles: ["ADMIN"] });
  expect(await screen.findByLabelText("Seuil de confiance")).toBeDisabled();
  expect(screen.getByText("Seul un super administrateur modifie les réglages globaux.")).toBeInTheDocument();
});
