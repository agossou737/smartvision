import { expect, test } from "@playwright/test";
import { api, sql } from "./helpers";

const MARK = "e2e journey";
let alertId: string;

test.beforeAll(async () => {
  const users = await api<{ items: { username: string; camera_ids: number[] }[] }>("super-admin", "GET", "/users?limit=200");
  expect(users.items.find((user) => user.username === "operator")!.camera_ids).toContain(3);
  // No API raises alerts before the engine does (phase 10): the journey inserts one, marked, and removes it after.
  alertId = sql(`insert into alerts (camera_id, alert_type, severity, description, status) values (3, 'RESTRICTED_ZONE_VIOLATION', 'CRITICAL', '${MARK}', 'NEW') returning id`).split("\n")[0];
});

test.afterAll(() => {
  sql(`delete from alerts where description = '${MARK}'`);
});

test("an admin takes an alert in charge and the operator's list updates live", async ({ page, browser }) => {
  const operator = await browser.newContext({ storageState: "playwright/.auth/operator.json" });
  const watching = await operator.newPage();
  await watching.goto("/alerts");
  const row = watching.getByRole("row").filter({ has: watching.getByRole("link", { name: "Véhicule en zone interdite" }) }).filter({ hasText: "Nouvelle" });
  await expect(row).toHaveCount(1);

  await page.goto(`/alerts/${alertId}`);
  await page.getByRole("button", { name: "Prendre en charge" }).click();
  await expect(page.getByText("Alerte prise en charge.")).toBeVisible();

  // No reload on the operator's page: the ALERT_UPDATED message refreshes the row.
  await expect(watching.getByRole("row").filter({ hasText: "Prise en charge" })).toHaveCount(1, { timeout: 10_000 });
  await operator.close();
});
