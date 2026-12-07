import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, expect, test } from "vitest";
import { camera } from "@/features/cameras/fixtures";
import { routeMessage, useLiveStore } from "@/features/live-state/useLiveStore";
import { renderRoutes } from "@/test/render";
import { server } from "@/test/server";
import { AlertsPage } from "./AlertsPage";
import { alert } from "./fixtures";

const routes = [{ path: "/alerts", element: <AlertsPage /> }];
let stored = alert();
let posts = 0;

beforeEach(() => {
  stored = alert();
  posts = 0;
  server.use(
    http.get("*/api/v1/cameras", () => HttpResponse.json({ items: [camera()], next_cursor: null })),
    http.get("*/api/v1/alerts", ({ request }) => {
      const status = new URL(request.url).searchParams.get("status");
      return HttpResponse.json({ items: !status || status === stored.status ? [stored] : [], next_cursor: null });
    }),
    http.post("*/api/v1/alerts/7/acknowledge", () => {
      posts += 1;
      stored = alert({ status: "ACKNOWLEDGED", acknowledged_at: "2026-12-07T09:31:00Z" });
      return HttpResponse.json(stored);
    }),
  );
});

const row = async () => (await screen.findByText("Véhicule en zone interdite")).closest("tr")!;

test("acknowledging a new alert marks it taken in charge with one request", async () => {
  renderRoutes(routes, { path: "/alerts", roles: ["SUPERVISOR"] });
  expect(await screen.findByText((_, element) => element?.tagName === "P" && element.textContent === "1 alerte à prendre en charge")).toBeInTheDocument();
  await userEvent.click(within(await row()).getByRole("button", { name: "Prendre en charge" }));
  expect(await within(await row()).findByText("Prise en charge")).toBeInTheDocument();
  expect(within(await row()).getByRole("button", { name: "Résoudre" })).toBeInTheDocument();
  expect(posts).toBe(1);
});

test("a conflict rolls the row back and shows the server detail", async () => {
  server.use(http.post("*/api/v1/alerts/7/acknowledge", () =>
    HttpResponse.json({ type: "about:blank", title: "Conflict", status: 409, detail: "alert is RESOLVED" }, { status: 409, headers: { "Content-Type": "application/problem+json" } })));
  renderRoutes(routes, { path: "/alerts", roles: ["SUPERVISOR"] });
  await userEvent.click(within(await row()).getByRole("button", { name: "Prendre en charge" }));
  expect(await screen.findByText("alert is RESOLVED")).toBeInTheDocument();
  expect(within(await row()).getByText("Nouvelle")).toBeInTheDocument();
});

test("an ALERT_UPDATED message updates the row without reload", async () => {
  const { queryClient } = renderRoutes(routes, { path: "/alerts" });
  expect(within(await row()).getByText("Nouvelle")).toBeInTheDocument();
  stored = alert({ status: "RESOLVED", resolved_at: "2026-12-07T09:40:00Z" });
  act(() => routeMessage({ type: "ALERT_UPDATED", alert: stored }, queryClient));
  expect(await within(await row()).findByText("Résolue")).toBeInTheDocument();
});

test("an operator sees alerts without actions", async () => {
  renderRoutes(routes, { path: "/alerts" });
  expect(within(await row()).queryByRole("button", { name: "Prendre en charge" })).not.toBeInTheDocument();
});

test("the alerts page subscribes to its cameras so ALERT_UPDATED reaches it", async () => {
  useLiveStore.setState({ cameraIds: [] });
  renderRoutes(routes, { path: "/alerts" });
  await row();
  await expect.poll(() => useLiveStore.getState().cameraIds).toEqual([3]);
});
