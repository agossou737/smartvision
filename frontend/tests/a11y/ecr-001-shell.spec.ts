import { expect, test } from "@playwright/test";
import { authFile, checkState, expectNoBlockingViolation } from "./session.ts";

test.use({ storageState: authFile("operator") });

test("ECR-001 success: shell with the role in the header, page focused and titled", async ({ page }) => {
  await page.goto("/");
  const title = page.getByRole("heading", { level: 1, name: "Caméras" });
  await expect(title).toBeFocused();
  await expect(page).toHaveTitle("Caméras | Smart Vision");
  await expect(page).toHaveURL(/\/cameras$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await checkState(page, "ecr-001-success");
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByRole("link", { name: "Caméras" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: /Opérateur/ }).click();
  await expect(page.getByRole("menuitem", { name: "Se déconnecter" })).toBeVisible();
  // axe measures contrast mid fade-in otherwise
  await page.getByRole("menu").evaluate((menu) => Promise.all(menu.getAnimations().map((a) => a.finished)));
  await page.screenshot({ path: "responsive-report/ecr-001-user-menu-1280.png" });
  await expectNoBlockingViolation(page);
});

test.describe(() => {
  test.use({ storageState: authFile("admin") });

  test("ECR-001 under 768 px: the menu is a sheet that closes after a choice", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/cameras");
    await expect(page.getByRole("button", { name: "Menu de Admin Dev, Administrateur" })).toBeVisible();
    await page.getByRole("button", { name: "Afficher ou masquer le menu" }).click();
    const entry = page.getByRole("link", { name: "Caméras" });
    await expect(entry).toBeVisible();
    await page.getByRole("dialog").evaluate((sheet) => Promise.all(sheet.getAnimations().map((a) => a.finished)));
    await page.screenshot({ path: "responsive-report/ecr-001-sheet-375.png" });
    await expectNoBlockingViolation(page);
    await entry.click();
    await expect(entry).toBeHidden();
  });
});

test.describe(() => {
  test.use({ storageState: authFile("supervisor") });

  test("ECR-001 empty: an unknown route says the page does not exist", async ({ page }) => {
    await page.goto("/page-inconnue");
    await expect(page.getByRole("heading", { level: 1, name: "Page introuvable" })).toBeFocused();
    await expect(page.getByRole("link", { name: "Retour aux caméras" })).toBeVisible();
    await checkState(page, "ecr-001-not-found");
  });
});

test("ECR-001 loading: skeleton of the shell while GET /me runs", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/v1/me", async (route) => {
    await held;
    await route.continue();
  });
  // the same text shows before the silent Keycloak round trip: wait for the held GET /me after it
  const me = page.waitForRequest("**/api/v1/me");
  await page.goto("/cameras");
  await me;
  await expect(page.getByRole("status")).toContainText("Connexion à Smart Vision...");
  await checkState(page, "ecr-001-loading");
  release();
  await expect(page.getByRole("heading", { level: 1, name: "Caméras" })).toBeVisible();
});

test("ECR-001 the sidebar collapsed to icons stays collapsed after a reload", async ({ page }) => {
  await page.goto("/cameras");
  await page.getByRole("button", { name: "Afficher ou masquer le menu" }).click();
  const sidebar = page.locator('[data-slot="sidebar"][data-state]');
  await expect(sidebar).toHaveAttribute("data-state", "collapsed");
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Caméras" })).toBeVisible();
  await expect(sidebar).toHaveAttribute("data-state", "collapsed");
  await page.screenshot({ path: "responsive-report/ecr-001-collapsed-1280.png" });
  await expectNoBlockingViolation(page);
});
