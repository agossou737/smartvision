import { expect, test } from "@playwright/test";
import { api, type Camera } from "./helpers";

const code = `e2e-file-${Date.now()}`;

test.afterAll(async () => {
  // A plain DELETE only disables; removing the row and its MediaMTX path is SUPER_ADMIN's permanent delete.
  const cameras = await api<{ items: Camera[] }>("super-admin", "GET", "/cameras?limit=200");
  for (const camera of cameras.items.filter((item) => item.code.startsWith("e2e-file-"))) await api("super-admin", "DELETE", `/cameras/${camera.id}?permanent=true`);
});

test("an admin creates a file camera and its connection test receives the stream", async ({ page }) => {
  await page.goto("/cameras/new");
  await page.getByLabel("Code").fill(code);
  await page.getByLabel("Nom").fill("Parcours e2e fichier");
  await page.getByRole("combobox", { name: "Type de source" }).click();
  await page.getByRole("option", { name: "Fichier MP4" }).click();
  await page.getByLabel("Adresse du flux").fill("parking.mp4");
  await page.getByRole("button", { name: "Créer la caméra" }).click();
  await expect(page).toHaveURL(/\/cameras$/);

  const cameras = await api<{ items: Camera[] }>("admin", "GET", "/cameras?limit=200");
  const created = cameras.items.find((item) => item.code === code)!;
  await page.goto(`/cameras/${created.id}`);
  // FFmpeg needs a few seconds to start publishing the looped file.
  await expect(async () => {
    await page.getByRole("button", { name: "Tester la connexion" }).click();
    await expect(page.getByText(/^Flux reçu/)).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
});
