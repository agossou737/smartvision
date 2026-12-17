import { expect, test, type Page } from "@playwright/test";
import { ensureTestCameras } from "./cameras.ts";
import { checkState, expectNoBlockingViolation, signIn } from "./session.ts";

const cameraList = "**/api/v1/cameras?*";
const title = (page: Page) => page.getByRole("heading", { level: 1, name: "Caméras" });
const settle = (page: Page, role: "menu" | "alertdialog") =>
  page.getByRole(role).evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));

test.beforeAll(ensureTestCameras);

test("ECR-003 success: table from 768 px, cards below, for a camera manager", async ({ page }) => {
  await page.goto("/cameras");
  await signIn(page, "admin");
  await expect(page.getByRole("link", { name: "Entrée nord" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Ajouter une caméra" })).toBeVisible();
  await checkState(page, "ecr-003-success");
  await page.setViewportSize({ width: 1280, height: 900 });
  const table = page.getByRole("table", { name: "Liste des caméras" });
  await expect(table).toBeVisible();
  await expect(table.getByText("cam.test.invalid:8554")).toBeVisible();
  await expect(table.getByText("rtsp://")).toHaveCount(0);
});

test("ECR-003 success: disable after confirmation, then re-enable from the list", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/cameras");
  await signIn(page, "admin");
  const table = page.getByRole("table", { name: "Liste des caméras" });
  const row = table.getByRole("row").filter({ hasText: "Parking sud" });
  const trigger = row.getByRole("button", { name: "Actions pour Parking sud" });
  await trigger.click();
  await settle(page, "menu");
  await page.screenshot({ path: "responsive-report/ecr-003-actions-1280.png" });
  await expectNoBlockingViolation(page);
  await page.getByRole("menuitem", { name: "Désactiver" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Désactiver la caméra Parking sud ?" });
  await expect(dialog).toBeVisible();
  await settle(page, "alertdialog");
  await page.screenshot({ path: "responsive-report/ecr-003-disable-dialog-1280.png" });
  await expectNoBlockingViolation(page);
  await dialog.getByRole("button", { name: "Désactiver" }).click();
  await expect(row.getByText("Désactivée")).toBeVisible();
  await expect(page.getByText("Caméra désactivée.")).toBeVisible();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.getByRole("menuitem", { name: "Réactiver" }).click();
  await expect(row.getByText("Active", { exact: true })).toBeVisible();
  await expect(page.getByText("Caméra réactivée.")).toBeVisible();
});

test("ECR-003 success: « Page suivante » puts the cursor in the URL", async ({ page }) => {
  // two cameras per page, so the real API returns a cursor with only the test cameras
  await page.route(cameraList, (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("limit", "2");
    return route.continue({ url: url.href });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/cameras");
  await signIn(page, "admin");
  await page.getByRole("link", { name: "Page suivante" }).click();
  await expect(page).toHaveURL(/\/cameras\?cursor=.+/);
  await expect(page.getByRole("link", { name: "Revenir au début" })).toBeVisible();
  await checkState(page, "ecr-003-next-page");
  await page.getByRole("link", { name: "Revenir au début" }).click();
  await expect(page).toHaveURL(/\/cameras$/);
});

test("ECR-003 empty: a reader without granted cameras is told whom to ask", async ({ page }) => {
  await page.goto("/cameras");
  // the dev supervisor has no camera granted (the dev operator has one)
  await signIn(page, "supervisor");
  await expect(page.getByRole("heading", { level: 2, name: "Aucune caméra ne vous est attribuée" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ajouter une caméra" })).toHaveCount(0);
  await checkState(page, "ecr-003-empty-reader");
});

test("ECR-003 empty: a manager without cameras gets one add action", async ({ page }) => {
  await page.route(cameraList, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [], next_cursor: null }) }),
  );
  await page.goto("/cameras");
  await signIn(page, "admin");
  await expect(page.getByRole("heading", { level: 2, name: "Aucune caméra" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ajouter une caméra" })).toHaveCount(1);
  await checkState(page, "ecr-003-empty-writer");
});

test("ECR-003 error: the list cannot be loaded", async ({ page }) => {
  await page.route(cameraList, (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/problem+json",
      body: JSON.stringify({ type: "about:blank", title: "Service Unavailable", status: 503 }),
    }),
  );
  await page.goto("/cameras");
  await signIn(page, "admin");
  // two retries with back-off for a 5xx before the alert
  await expect(page.getByRole("alert")).toContainText("La liste des caméras n'a pas pu être chargée.", { timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Réessayer" })).toBeVisible();
  await checkState(page, "ecr-003-error");
});

test("ECR-003 loading: skeleton rows while the list loads", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(cameraList, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/cameras");
  await signIn(page, "admin");
  await expect(title(page)).toBeVisible();
  await expect(page.getByRole("status")).toContainText("Chargement des caméras...");
  await checkState(page, "ecr-003-loading");
  release();
  await expect(page.getByRole("link", { name: "Entrée nord" }).first()).toBeVisible();
});
