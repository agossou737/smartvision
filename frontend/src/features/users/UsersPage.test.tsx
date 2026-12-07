import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, expect, test } from "vitest";
import { RequireRole } from "@/app/RequireRole";
import { camera } from "@/features/cameras/fixtures";
import { renderRoutes } from "@/test/render";
import { server } from "@/test/server";
import { AuditPage } from "./AuditPage";
import { UsersPage } from "./UsersPage";

const routes = [{ element: <RequireRole superAdmin />, children: [{ path: "/users", element: <UsersPage /> }, { path: "/audit", element: <AuditPage /> }] }];
const user = { id: 4, username: "operator", display_name: "Operator Dev", role: "OPERATOR", is_active: true, last_seen_at: null, camera_ids: [5] };
let sent: unknown;
let auditCursors: (string | null)[] = [];

beforeEach(() => {
  sent = undefined;
  auditCursors = [];
  server.use(
    http.get("*/api/v1/cameras", () => HttpResponse.json({ items: [camera({ id: 3, name: "Entrée" }), camera({ id: 5, name: "Sortie" })], next_cursor: null })),
    http.get("*/api/v1/users", () => HttpResponse.json({ items: [user], next_cursor: null })),
    http.put("*/api/v1/users/4/cameras", async ({ request }) => {
      sent = await request.json();
      return HttpResponse.json({ ...user, camera_ids: [3, 5] });
    }),
    http.get("*/api/v1/audit", ({ request }) => {
      const cursor = new URL(request.url).searchParams.get("cursor");
      auditCursors.push(cursor);
      const entry = (id: number, action: string) => ({ id, occurred_at: "2026-12-07T10:00:00Z", actor_id: 4, actor_type: "user", action, target_type: "camera", target_id: "3", outcome: "SUCCESS", ip_address: "10.0.0.9", details: null });
      return HttpResponse.json(cursor ? { items: [entry(1, "CAMERA_UPDATED")], next_cursor: null } : { items: [entry(2, "LOGIN")], next_cursor: "c2" });
    }),
  );
});

test("saving grants sends the selected camera ids in order", async () => {
  renderRoutes(routes, { path: "/users", roles: ["SUPER_ADMIN"] });
  const row = (await screen.findByText("Operator Dev")).closest("tr")!;
  await userEvent.click(within(row).getByRole("button", { name: "Droits de Operator Dev" }));
  await userEvent.click(await screen.findByRole("checkbox", { name: "Entrée" }));
  await userEvent.click(screen.getByRole("button", { name: "Enregistrer les droits" }));
  await screen.findByText("Droits de Operator Dev enregistrés.");
  expect(sent).toEqual({ camera_ids: [3, 5] });
});

test("an admin visiting the users screen is refused", async () => {
  renderRoutes(routes, { path: "/users", roles: ["ADMIN"] });
  expect(await screen.findByText("Accès réservé")).toBeInTheDocument();
  expect(screen.queryByText("Operator Dev")).not.toBeInTheDocument();
});

test("audit load more uses the next cursor", async () => {
  renderRoutes(routes, { path: "/audit", roles: ["SUPER_ADMIN"] });
  await userEvent.click(await screen.findByRole("button", { name: "Charger plus" }));
  expect(await screen.findByText("CAMERA_UPDATED")).toBeInTheDocument();
  expect(screen.getByText("LOGIN")).toBeInTheDocument();
  expect(auditCursors).toEqual([null, "c2"]);
});

test("accounts that see every camera get no grants button", async () => {
  const engine = { ...user, id: 9, username: "service-account-smart-vision-ai-engine", display_name: "Moteur", role: "AI_ENGINE", camera_ids: [] };
  server.use(http.get("*/api/v1/users", () => HttpResponse.json({ items: [engine], next_cursor: null })));
  renderRoutes(routes, { path: "/users", roles: ["SUPER_ADMIN"] });
  const row = (await screen.findByText("Moteur")).closest("tr")!;
  expect(within(row).getByText("Toutes")).toBeInTheDocument();
  expect(within(row).queryByRole("button")).not.toBeInTheDocument();
});
