import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, expect, test } from "vitest";
import { camera } from "@/features/cameras/fixtures";
import { renderRoutes } from "@/test/render";
import { server } from "@/test/server";
import { formatDuration } from "./duration";
import { session } from "./fixtures";
import { HistoryPage } from "./HistoryPage";
import i18n from "@/i18n";

const routes = [{ path: "/history", element: <HistoryPage /> }];
let requests: URLSearchParams[] = [];
let pages: Record<string, { items: unknown[]; next_cursor: string | null }> = {};

beforeEach(() => {
  requests = [];
  pages = { first: { items: [session()], next_cursor: null } };
  server.use(
    http.get("*/api/v1/cameras", () => HttpResponse.json({ items: [camera()], next_cursor: null })),
    http.get("*/api/v1/sessions", ({ request }) => {
      const params = new URL(request.url).searchParams;
      requests.push(params);
      return HttpResponse.json(pages[params.get("cursor") ?? "first"]);
    }),
  );
});

const last = () => requests[requests.length - 1];

test("filters in the URL reach the API and the controls", async () => {
  renderRoutes(routes, { path: "/history?category=bus&state=PARKED&camera_id=3" });
  expect(await screen.findByText("#004")).toBeInTheDocument();
  expect(last().get("category")).toBe("bus");
  expect(last().get("state")).toBe("PARKED");
  expect(last().get("camera_id")).toBe("3");
  expect(screen.getByRole("combobox", { name: "Catégorie" })).toHaveTextContent("Bus");

  await userEvent.type(screen.getByLabelText("Du"), "2026-12-01");
  await screen.findByText("#004");
  expect(last().get("from")).toBe(new Date("2026-12-01T00:00:00").toISOString());
  expect(last().get("category")).toBe("bus");
});

test("load more asks for the next cursor and keeps the first page", async () => {
  pages = { first: { items: [session()], next_cursor: "abc" }, abc: { items: [session({ display_number: 5 })], next_cursor: null } };
  renderRoutes(routes, { path: "/history" });
  await userEvent.click(await screen.findByRole("button", { name: "Charger plus" }));
  expect(await screen.findByText("#005")).toBeInTheDocument();
  expect(screen.getByText("#004")).toBeInTheDocument();
  expect(last().get("cursor")).toBe("abc");
  expect(screen.queryByRole("button", { name: "Charger plus" })).not.toBeInTheDocument();
});

test("an empty filtered list offers to reset the filters", async () => {
  pages = { first: { items: [], next_cursor: null } };
  renderRoutes(routes, { path: "/history?category=bus" });
  expect(await screen.findByText("Aucun véhicule pour ces filtres.")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Réinitialiser" }));
  await screen.findByText("Aucun véhicule enregistré pour l'instant.");
  expect(last().get("category")).toBeNull();
});

test("a presence of 3725 s reads in hours, minutes and seconds", () => {
  expect(formatDuration(3725, i18n.t)).toBe("1 h 2 min 5 s");
  expect(formatDuration(45, i18n.t)).toBe("45 s");
  expect(formatDuration(0, i18n.t)).toBe("0 s");
});
