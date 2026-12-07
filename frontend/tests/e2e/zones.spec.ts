import { expect, test } from "@playwright/test";
import { api } from "./helpers";

const LABEL = "E2E1";

test.afterAll(async () => {
  const spaces = await api<{ id: number; label: string }[]>("admin", "GET", "/cameras/3/spaces");
  for (const space of spaces.filter((item) => item.label === LABEL)) await api("admin", "DELETE", `/cameras/3/spaces/${space.id}`);
});

test("an admin draws a 4 point space and finds it on the dashboard", async ({ page }) => {
  await page.goto("/cameras/3/zones");
  await page.getByRole("button", { name: "Nouvelle place" }).click();
  const box = (await page.getByRole("group", { name: "Plan de la caméra" }).boundingBox())!;
  for (const [x, y] of [[0.05, 0.85], [0.12, 0.85], [0.12, 0.95], [0.05, 0.95]]) await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
  await page.getByRole("button", { name: "Fermer la forme" }).click();
  await page.getByLabel("Numéro de la place").fill(LABEL);
  await page.getByRole("button", { name: "Enregistrer la place" }).click();
  await expect(page.getByText(`Place ${LABEL} enregistrée`)).toBeVisible();

  await page.getByRole("navigation", { name: "Navigation principale" }).getByRole("link", { name: "Tableau de bord" }).click();
  await expect(page.getByRole("listitem", { name: new RegExp(`^${LABEL} `) })).toBeVisible();
});
