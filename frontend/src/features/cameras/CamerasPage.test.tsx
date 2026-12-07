import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { expect, test } from "vitest";
import { renderRoutes } from "@/test/render";
import { server } from "@/test/server";
import { CamerasPage } from "./CamerasPage";
import { camera } from "./fixtures";

function listReturns(items: unknown[]) {
  server.use(
    http.get("*/api/v1/cameras", () => HttpResponse.json({ items, next_cursor: null })),
    http.get("*/api/v1/cameras/:id/snapshot", () => new HttpResponse(null, { status: 503 })),
  );
}

const routes = [{ path: "/cameras", element: <CamerasPage /> }, { path: "/cameras/new", element: <p>form</p> }];

test("the list shows each camera's name and status label", async () => {
  listReturns([camera(), camera({ id: 4, name: "Parking du personnel", is_enabled: false, status: "OFFLINE" })]);
  renderRoutes(routes, { path: "/cameras" });
  const table = await screen.findByRole("table");
  expect(within(table).getByText("Parking visiteurs")).toBeInTheDocument();
  expect(within(table).getByText("Connexion en cours")).toBeInTheDocument();
  expect(within(table).getByText("Désactivée")).toBeInTheDocument();
});

test("an empty list invites an admin to add a camera", async () => {
  listReturns([]);
  renderRoutes(routes, { path: "/cameras", roles: ["ADMIN"] });
  expect(await screen.findByText("Aucune caméra. Ajoutez la première pour commencer.")).toBeInTheDocument();
  expect(screen.getAllByRole("link", { name: "Ajouter une caméra" }).length).toBeGreaterThan(0);
});

test("an empty list offers no creation to an operator", async () => {
  listReturns([]);
  renderRoutes(routes, { path: "/cameras" });
  expect(await screen.findByText("Aucune caméra pour l'instant.")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Ajouter une caméra" })).not.toBeInTheDocument();
});

test("an operator sees no row actions", async () => {
  listReturns([camera()]);
  renderRoutes(routes, { path: "/cameras" });
  await screen.findByRole("table");
  expect(screen.queryByRole("button", { name: /Actions/ })).not.toBeInTheDocument();
});

test("an admin's row actions offer edit, test, disable and zones but not delete", async () => {
  listReturns([camera()]);
  renderRoutes(routes, { path: "/cameras", roles: ["ADMIN"] });
  const table = await screen.findByRole("table");
  await userEvent.click(within(table).getByRole("button", { name: "Actions pour Parking visiteurs" }));
  const items = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
  expect(items).toEqual(["Modifier", "Tester la connexion", "Désactiver", "Zones"]);
});

test("a failed list shows an error with retry", async () => {
  server.use(http.get("*/api/v1/cameras", () => HttpResponse.json({ title: "Service Unavailable", status: 503 }, { status: 503 })));
  renderRoutes(routes, { path: "/cameras" });
  expect(await screen.findByRole("button", { name: "Réessayer" })).toBeInTheDocument();
});
