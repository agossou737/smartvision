import { expect, test } from "@playwright/test";
import { api, seedPassword, type Camera } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });

test("an operator signs in and sees only the cameras granted to them", async ({ page }) => {
  const users = await api<{ items: { username: string; camera_ids: number[] }[] }>("super-admin", "GET", "/users?limit=200");
  const granted = users.items.find((user) => user.username === "operator")!.camera_ids;
  const cameras = await api<{ items: Camera[] }>("super-admin", "GET", "/cameras?limit=200");
  const expected = cameras.items.filter((camera) => granted.includes(camera.id)).map((camera) => camera.name).sort();

  await page.goto("/");
  await page.getByLabel("Username or email").fill("operator");
  await page.getByLabel("Password", { exact: true }).fill(seedPassword("operator"));
  await page.getByRole("button", { name: "Sign In" }).click();
  const nav = page.getByRole("navigation", { name: "Navigation principale" });
  await expect(nav.getByText("Opérateur")).toBeVisible();
  await expect(nav.getByRole("link", { name: "Configuration IA" })).toHaveCount(0);

  await nav.getByRole("link", { name: "Caméras" }).click();
  const rows = page.getByRole("main").getByRole("row").filter({ hasNot: page.getByRole("columnheader") });
  await expect(rows).toHaveCount(expected.length);
  for (const name of expected) await expect(rows.filter({ hasText: name })).toHaveCount(1);
});
