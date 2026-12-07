import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { expect, test } from "vitest";
import { renderRoutes } from "@/test/render";
import { server } from "@/test/server";
import { session } from "./fixtures";
import { SessionDetail } from "./SessionDetail";

test("the detail lists the vehicle's events oldest first", async () => {
  const row = session();
  const event = (id: number, event_type: string, occurred_at: string) => ({ id, camera_id: 3, session_id: row.id, event_type, occurred_at });
  server.use(
    http.get(`*/api/v1/sessions/${row.id}`, () => HttpResponse.json(row)),
    http.get("*/api/v1/events", () => HttpResponse.json({ items: [event(2, "PARKING_FREED", "2026-12-07T09:00:00Z"), event(1, "PARKING_OCCUPIED", "2026-12-07T08:01:00Z")], next_cursor: null })),
  );
  renderRoutes([{ path: "/history/:sessionId", element: <SessionDetail /> }], { path: `/history/${row.id}` });
  expect(await screen.findByRole("heading", { name: "Véhicule #004, Voiture" })).toBeInTheDocument();
  const items = within(await screen.findByRole("list")).getAllByRole("listitem");
  expect(items.map((item) => item.textContent)).toEqual([expect.stringContaining("Occupe une place"), expect.stringContaining("Libère une place")]);
});
