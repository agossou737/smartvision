import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, openSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { ROOT, tokenFor } from "./helpers";

// Google Chrome decodes H.264; Playwright's bundled Chromium does not.
test.use({ channel: "chrome", storageState: "playwright/.auth/operator.json" });

let worker: ChildProcess;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  mkdirSync("test-results", { recursive: true });
  const log = openSync("test-results/camera-worker.log", "w");
  worker = spawn(`${ROOT}ai-engine/.venv/bin/python`, ["-m", "smart_vision_ai.camera_worker", "--camera-id", "3"], { cwd: `${ROOT}ai-engine`, stdio: ["ignore", log, log] });
  // Wait until the engine publishes cam_3_ai, so the page measures playback and not the model's warm-up.
  await expect(async () => {
    const response = await fetch("http://127.0.0.1:8888/cam_3_ai/index.m3u8", { headers: { Authorization: `Bearer ${await tokenFor("operator")}` } });
    expect(response.status).toBe(200);
  }).toPass({ timeout: 100_000, intervals: [2_000] });
});

test.afterAll(() => {
  worker?.kill("SIGTERM");
});

test("an operator watches cam_3_ai across token refreshes, then opens the alerts", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/live/3");
  const video = page.locator("video");
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState), { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  const start = await video.evaluate((element: HTMLVideoElement) => element.currentTime);

  // Access tokens last 60 s during the run (global setup): 150 s spans two refreshes.
  await page.waitForTimeout(150_000);
  expect(await video.evaluate((element: HTMLVideoElement) => element.readyState)).toBeGreaterThanOrEqual(2);
  expect(await video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(start + 100);

  await page.getByRole("navigation", { name: "Navigation principale" }).getByRole("link", { name: /^Alertes/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Alertes" })).toBeVisible();
  await expect(page.getByRole("table").or(page.getByText("Aucune alerte pour l'instant."))).toBeVisible();
  await expect(page.getByRole("button", { name: "Réessayer" })).toHaveCount(0);
});
