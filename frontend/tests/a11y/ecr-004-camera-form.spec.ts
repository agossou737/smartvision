import { expect, test, type Page } from "@playwright/test";
import { cameraIdOf, ensureTestCameras, removeCamera } from "./cameras.ts";
import { authFile, checkState } from "./session.ts";

test.use({ storageState: authFile("admin") });

// Created by the success proof and deleted for good before and after it, so every run starts clean.
const formCamera = { code: "QA-FORM-CREE", url: "rtsp://viewer:s3cret@cam-form.test.invalid:8554/flux1" };

const sourceUrl = (page: Page) => page.getByLabel(/adresse de la source/i);
const save = (page: Page) => page.getByRole("button", { name: "Enregistrer" }).click();

async function fillNewCamera(page: Page, code: string, url: string) {
  await page.getByLabel("Code").fill(code);
  await page.getByLabel("Nom", { exact: true }).fill("Caméra du formulaire");
  await page.getByRole("combobox", { name: "Type de source" }).click();
  await page.getByRole("option", { name: "Caméra IP (RTSP)" }).click();
  await sourceUrl(page).fill(url);
}

test.beforeAll(async () => {
  await ensureTestCameras();
  await removeCamera(formCamera.code);
});
test.afterAll(() => removeCamera(formCamera.code));

test("ECR-004 creation: empty form, the address masked until « Afficher »", async ({ page }) => {
  await page.goto("/cameras/new");
  await expect(page.getByRole("heading", { level: 1, name: "Ajouter une caméra" })).toBeVisible();
  // masked by CSS, never a password field the browser would offer to save
  await expect(sourceUrl(page)).toHaveAttribute("type", "text");
  await expect(sourceUrl(page)).toHaveCSS("-webkit-text-security", "disc");
  await checkState(page, "ecr-004-create");
  await page.getByRole("button", { name: "Afficher", exact: true }).click();
  await expect(sourceUrl(page)).toHaveCSS("-webkit-text-security", "none");
  await page.getByRole("button", { name: "Masquer", exact: true }).click();
  await expect(sourceUrl(page)).toHaveAttribute("type", "text");
  await expect(sourceUrl(page)).toHaveCSS("-webkit-text-security", "disc");
});

test("ECR-004 error: the summary lists the refused fields and takes the focus", async ({ page }) => {
  await page.goto("/cameras/new");
  await save(page);
  const summary = page.getByRole("alert", { name: "Corrigez les champs suivants" });
  await expect(summary).toBeFocused();
  await expect(summary.getByRole("link")).toHaveText(["Code", "Nom", "Type de source", "Adresse de la source"]);
  await checkState(page, "ecr-004-create-errors");
  await summary.getByRole("link", { name: "Nom" }).click();
  await expect(page.getByLabel("Nom", { exact: true })).toBeFocused();
});

test("ECR-004 error: a code already used is refused by the server (409)", async ({ page }) => {
  await page.goto("/cameras/new");
  await fillNewCamera(page, "QA-ENTREE-NORD", formCamera.url);
  await save(page);
  await expect(page.getByText("Ce code est déjà utilisé par une autre caméra.")).toBeVisible();
  await expect(page.getByLabel("Code")).toHaveAttribute("aria-invalid", "true");
  await expect(sourceUrl(page)).toHaveValue("");
  await checkState(page, "ecr-004-conflict");
});

test("ECR-004 error: the server does not answer, the entries are kept", async ({ page }) => {
  await page.route("**/api/v1/cameras", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 503,
          contentType: "application/problem+json",
          body: JSON.stringify({ type: "about:blank", title: "Service Unavailable", status: 503 }),
        })
      : route.continue(),
  );
  await page.goto("/cameras/new");
  await fillNewCamera(page, formCamera.code, formCamera.url);
  await save(page);
  await expect(page.getByRole("alert").filter({ hasText: "Le serveur ne répond pas." })).toBeFocused();
  await expect(page.getByLabel("Code")).toHaveValue(formCamera.code);
  await checkState(page, "ecr-004-server-error");
});

test("ECR-004 success: create, open the raw live view, then edit and return to the list", async ({ page }) => {
  await page.goto("/cameras/new");
  await fillNewCamera(page, formCamera.code, formCamera.url);
  await save(page);
  await expect(page).toHaveURL(/\/cameras\/\d+\/live\?stream=raw$/);
  await expect(page.getByRole("radio", { name: "Brut" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText("Caméra créée.")).toBeVisible();
  const id = new URL(page.url()).pathname.split("/")[2];

  await page.goto(`/cameras/${id}/edit`);
  await expect(page.getByRole("heading", { level: 1, name: "Modifier la caméra Caméra du formulaire" })).toBeVisible();
  await expect(page.getByText("cam-form.test.invalid:8554")).toBeVisible();
  await expect(page.getByText(formCamera.code)).toBeVisible();
  await expect(sourceUrl(page)).toHaveValue("");
  expect(await page.content()).not.toContain("s3cret");
  await checkState(page, "ecr-004-edit");

  await page.getByLabel("Lieu (facultatif)").fill("Parking du formulaire");
  await save(page);
  await expect(page).toHaveURL(/\/cameras$/);
  await expect(page.getByText("Modifications enregistrées.")).toBeVisible();
});

test("ECR-004 loading: skeleton of the three groups while the camera loads", async ({ page }) => {
  const id = await cameraIdOf("QA-ENTREE-NORD");
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/api/v1/cameras/${id}`, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`/cameras/${id}/edit`);
  await expect(page.getByRole("status")).toContainText("Chargement de la caméra...");
  await checkState(page, "ecr-004-loading");
  release();
  await expect(page.getByRole("heading", { level: 1, name: "Modifier la caméra Entrée nord" })).toBeVisible();
});

test("ECR-004 empty: a camera that does not exist or is not granted", async ({ page }) => {
  await page.goto("/cameras/999999999/edit");
  await expect(page.getByRole("heading", { level: 1, name: "Caméra introuvable" })).toBeVisible();
  await checkState(page, "ecr-004-not-found");
});

test.describe(() => {
  test.use({ storageState: authFile("operator") });

  test("ECR-004 empty: a reader is told the action is for administrators", async ({ page }) => {
    await page.goto("/cameras/new");
    await expect(page.getByRole("heading", { level: 1, name: "Action réservée aux administrateurs" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Enregistrer" })).toHaveCount(0);
    await checkState(page, "ecr-004-reader");
  });
});
