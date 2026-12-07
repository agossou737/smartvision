import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { expect, test } from "vitest";
import { camera } from "@/features/cameras/fixtures";
import { renderRoutes } from "@/test/render";
import { server } from "@/test/server";
import { DashboardPage } from "./DashboardPage";

const statuses = ["UNAVAILABLE", "UNAVAILABLE", "OCCUPIED", "OCCUPIED", "OCCUPIED", "OCCUPIED", "FREE", "FREE", "FREE"];
const spaces = statuses.map((status, i) => ({ id: i + 1, camera_id: 3, label: `S0${i + 1}`, zone_id: 7, polygon: [[0, 0], [1, 0], [1, 1]], status }));
const zone = { id: 7, camera_id: 3, name: "Rang sud", zone_type: "PARKING", polygon: [[0, 0], [1, 0], [1, 1]], is_active: true };
const routes = [{ path: "/", element: <DashboardPage /> }];

function api({ spaceList = spaces, alertsFail = false } = {}) {
  server.use(
    http.get("*/api/v1/cameras", () => HttpResponse.json({ items: [camera()], next_cursor: null })),
    http.get("*/api/v1/cameras/3/spaces", () => HttpResponse.json(spaceList)),
    http.get("*/api/v1/cameras/3/zones", () => HttpResponse.json([zone])),
    http.get("*/api/v1/alerts", () => alertsFail
      ? HttpResponse.json({ title: "Service Unavailable", status: 503 }, { status: 503 })
      : HttpResponse.json({ items: [], next_cursor: null })),
  );
}

test("the lead figure shows free spaces over the total", async () => {
  api();
  renderRoutes(routes);
  const lead = await screen.findByRole("region", { name: "Places libres" });
  expect(await within(lead).findByText(/places libres sur/)).toHaveTextContent("3 places libres sur 9");
  expect(within(lead).getByRole("listitem", { name: "S07 libre" })).toBeInTheDocument();
  expect(within(lead).getByRole("listitem", { name: "S01 indisponible" })).toBeInTheDocument();
});

test("without spaces an admin is sent to the zone editor", async () => {
  api({ spaceList: [] });
  renderRoutes(routes, { roles: ["ADMIN"] });
  expect(await screen.findByText("Aucune place définie. Dessinez-les dans l'éditeur de zones.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Ouvrir l'éditeur de zones" })).toHaveAttribute("href", "/cameras/3/zones");
});

test("without spaces an operator gets no editor link", async () => {
  api({ spaceList: [] });
  renderRoutes(routes);
  await screen.findByText("Aucune place définie. Dessinez-les dans l'éditeur de zones.");
  expect(screen.queryByRole("link", { name: "Ouvrir l'éditeur de zones" })).not.toBeInTheDocument();
});

test("an alerts failure stays inside the alerts card", async () => {
  api({ alertsFail: true });
  renderRoutes(routes);
  const alerts = await screen.findByRole("region", { name: "Alertes à traiter" });
  expect(await within(alerts).findByRole("button", { name: "Réessayer" })).toBeInTheDocument();
  expect(await screen.findByText(/places libres sur/)).toHaveTextContent("3 places libres sur 9");
});
