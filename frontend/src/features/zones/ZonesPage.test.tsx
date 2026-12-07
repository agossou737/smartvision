import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, test } from "vitest";
import { camera } from "@/features/cameras/fixtures";
import { renderRoutes } from "@/test/render";
import { server } from "@/test/server";
import { ZonesPage } from "./ZonesPage";

const zone = { id: 7, camera_id: 3, name: "Rang sud", zone_type: "PARKING", polygon: [[0.1, 0.1], [0.5, 0.1], [0.5, 0.5]], max_parking_seconds: null, is_active: true };
const routes = [{ path: "/cameras/:cameraId/zones", element: <ZonesPage /> }];
const posted: { zone?: Record<string, unknown>; patch?: Record<string, unknown> } = {};

const measure = SVGElement.prototype.getBoundingClientRect;
afterEach(() => { SVGElement.prototype.getBoundingClientRect = measure; });

beforeEach(() => {
  delete posted.zone;
  delete posted.patch;
  // The canvas measures the displayed image; jsdom lays nothing out.
  SVGElement.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 500, width: 1000, height: 500, toJSON: () => ({}) });
  server.use(
    http.get("*/api/v1/cameras/3", () => HttpResponse.json(camera())),
    http.get("*/api/v1/cameras/3/snapshot", () => new HttpResponse(null, { status: 503 })),
    http.get("*/api/v1/cameras/3/zones", () => HttpResponse.json([zone])),
    http.get("*/api/v1/cameras/3/spaces", () => HttpResponse.json([])),
    http.post("*/api/v1/cameras/3/zones", async ({ request }) => {
      posted.zone = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json({ ...zone, id: 8, ...posted.zone }, { status: 201 });
    }),
    http.patch("*/api/v1/cameras/3/zones/7", async ({ request }) => {
      posted.patch = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json({ ...zone, ...posted.patch });
    }),
  );
});

const canvas = () => screen.getByRole("group", { name: "Plan de la caméra" });
const clickAt = (x: number, y: number) => fireEvent.click(canvas(), { clientX: x, clientY: y });

test("saving a 2 point polygon asks for at least 3 points", async () => {
  renderRoutes(routes, { path: "/cameras/3/zones", roles: ["ADMIN"] });
  await userEvent.click(await screen.findByRole("button", { name: "Nouvelle zone" }));
  clickAt(100, 100);
  clickAt(500, 100);
  await userEvent.type(screen.getByLabelText("Nom de la zone"), "Entrée");
  await userEvent.click(screen.getByRole("button", { name: "Enregistrer la zone" }));
  expect(await screen.findByText("Au moins 3 points.")).toBeInTheDocument();
  expect(posted.zone).toBeUndefined();
});

test("a new zone is sent with its normalised polygon", async () => {
  renderRoutes(routes, { path: "/cameras/3/zones", roles: ["ADMIN"] });
  await userEvent.click(await screen.findByRole("button", { name: "Nouvelle zone" }));
  clickAt(100, 50);
  clickAt(900, 50);
  clickAt(900, 450);
  clickAt(104, 52);
  await userEvent.type(screen.getByLabelText("Nom de la zone"), "Entrée");
  await userEvent.click(screen.getByRole("button", { name: "Enregistrer la zone" }));
  await screen.findByText("Zone Entrée enregistrée");
  expect(posted.zone).toEqual({ name: "Entrée", zone_type: "PARKING", polygon: [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9]], is_active: true });
});

test("an arrow key moves a focused point by 1 percent", async () => {
  renderRoutes(routes, { path: "/cameras/3/zones", roles: ["ADMIN"] });
  const list = await screen.findByRole("list", { name: "Zones" });
  await userEvent.click(within(list).getByRole("button", { name: "Modifier la forme de Rang sud" }));
  const handle = screen.getByRole("button", { name: "Point 1 sur 3 de Rang sud" });
  handle.focus();
  await userEvent.keyboard("{ArrowRight}{ArrowDown}");
  await userEvent.click(screen.getByRole("button", { name: "Enregistrer la forme" }));
  await screen.findByText("Zone Rang sud enregistrée");
  expect(posted.patch).toEqual({ polygon: [[0.11, 0.11], [0.5, 0.1], [0.5, 0.5]] });
});

test("dragging or clicking a placed point does not add another point", async () => {
  renderRoutes(routes, { path: "/cameras/3/zones", roles: ["ADMIN"] });
  await userEvent.click(await screen.findByRole("button", { name: "Nouvelle zone" }));
  clickAt(100, 50);
  clickAt(900, 50);
  clickAt(900, 450);
  const second = screen.getByRole("button", { name: /^Point 2 sur 3/ });
  fireEvent.pointerDown(second, { clientX: 900, clientY: 50 });
  fireEvent.pointerMove(canvas(), { clientX: 800, clientY: 60 });
  fireEvent.pointerUp(canvas(), { clientX: 800, clientY: 60 });
  fireEvent.click(second, { clientX: 800, clientY: 60 });
  fireEvent.click(screen.getByRole("button", { name: /^Point 3 sur 3/ }), { clientX: 900, clientY: 450 });
  expect(screen.getByText("3 points placés")).toBeInTheDocument();
});
