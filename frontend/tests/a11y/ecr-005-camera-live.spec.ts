import { expect, test, type Page, type Route } from "@playwright/test";
import { cameraIdOf, ensureTestCameras } from "./cameras.ts";
import { authFile, checkState } from "./session.ts";

test.use({
  storageState: authFile("admin"),
  // two peers of the same headless page do not resolve each other's mDNS host candidates
  launchOptions: { args: ["--disable-features=WebRtcHideLocalIpsWithMdns"] },
});

// MediaMTX is cross-origin: a fulfilled answer needs the CORS headers MediaMTX itself sends
const cors = { "Access-Control-Allow-Origin": "http://localhost:5181", "Access-Control-Expose-Headers": "Location" };
const mediamtx = "http://127.0.0.1:8889/";
const whep = `${mediamtx}**/whep`;
const status = (page: Page) => page.getByRole("status").filter({ hasNotText: "Chargement" });

let fileCamera = 0;

test.beforeAll(async () => {
  await ensureTestCameras();
  // a FILE camera with no publisher: MediaMTX answers 404 to an authorized read
  fileCamera = await cameraIdOf("QA-QUAI-3");
});

/** Answers the WHEP offer from a second peer in the page that sends a drawn canvas: a real WebRTC session without MediaMTX. */
async function answerFromCanvas(page: Page, route: Route) {
  const offer = route.request().postData() ?? "";
  const answer = await page.evaluate(async (sdp) => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no 2d context");
    let frame = 0;
    setInterval(() => {
      context.fillStyle = frame++ % 2 ? "#3a4a5a" : "#4a5a6a";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }, 100);
    const sender = new RTCPeerConnection();
    for (const track of canvas.captureStream(10).getTracks()) sender.addTrack(track);
    await sender.setRemoteDescription({ type: "offer", sdp });
    await sender.setLocalDescription(await sender.createAnswer());
    await new Promise<void>((resolve) => {
      const done = () => sender.iceGatheringState === "complete" && resolve();
      sender.addEventListener("icegatheringstatechange", done);
      done();
    });
    Object.assign(window, { canvasSender: sender });
    return sender.localDescription?.sdp ?? "";
  }, offer);
  await route.fulfill({ status: 201, contentType: "application/sdp", headers: { ...cors, Location: "/cam_test/whep/session" }, body: answer });
}

test("ECR-005 success: the video plays with « En direct », and the mode sentence follows the stream", async ({ page }) => {
  await page.route(whep, (route) => answerFromCanvas(page, route));
  await page.route(`${mediamtx}**/whep/session`, (route) => route.fulfill({ status: 200, headers: cors }));
  await page.goto(`/cameras/${fileCamera}/live`);
  await expect(page.getByRole("heading", { level: 1, name: "Quai de chargement 3" })).toBeFocused();
  await expect(status(page)).toHaveText("En direct", { timeout: 15_000 });
  await expect(page.getByLabel("Direct de la caméra Quai de chargement 3, flux annoté")).toBeVisible();
  await expect(page.getByText("Annoté, jusqu'à 10 images par seconde")).toBeVisible();
  await expect(page.getByRole("radio", { name: "Annoté" })).toHaveAttribute("aria-checked", "true");
  await checkState(page, "ecr-005-playing");
});

test("ECR-005 empty: an unpublished stream is unavailable, « Voir le flux brut » switches the path", async ({ page }) => {
  const paths: string[] = [];
  page.on("request", (request) => request.url().endsWith("/whep") && paths.push(new URL(request.url()).pathname));
  await page.goto(`/cameras/${fileCamera}/live`);
  await expect(page.getByRole("heading", { level: 2, name: "Flux indisponible" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Le moteur d'analyse ne publie pas ce flux pour le moment.")).toBeVisible();
  await expect(page.getByText("Nouvelle tentative automatique toutes les 15 secondes.")).toBeVisible();
  await checkState(page, "ecr-005-unavailable-ai");
  await page.getByRole("button", { name: "Voir le flux brut" }).click();
  await expect(page).toHaveURL(/\?stream=raw$/);
  await expect(page.getByText("La caméra ne transmet pas d'image pour le moment.")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Brut, cadence d'origine de la caméra, sans annotation.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Voir le flux brut" })).toHaveCount(0);
  expect(paths).toContain(`/cam_${fileCamera}_ai/whep`);
  expect(paths.at(-1)).toBe(`/cam_${fileCamera}/whep`);
  await checkState(page, "ecr-005-unavailable-raw");
});

test("ECR-005 empty: a disabled camera says so and sends no WHEP request", async ({ page }) => {
  let whepRequests = 0;
  page.on("request", (request) => request.url().startsWith(mediamtx) && whepRequests++);
  await page.route(`**/api/v1/cameras/${fileCamera}`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), is_enabled: false } });
  });
  await page.goto(`/cameras/${fileCamera}/live`);
  await expect(page.getByRole("heading", { level: 2, name: "Caméra désactivée" })).toBeVisible();
  await expect(page.getByText("Vous pouvez la réactiver depuis la liste des caméras.")).toBeVisible();
  await checkState(page, "ecr-005-disabled");
  expect(whepRequests).toBe(0);
});

test("ECR-005 loading: page skeleton, then « Connexion au flux... » while WHEP answers", async ({ page }) => {
  let releaseCamera = () => {};
  const camera = new Promise<void>((resolve) => (releaseCamera = resolve));
  await page.route(`**/api/v1/cameras/${fileCamera}`, async (route) => {
    await camera;
    await route.continue();
  });
  await page.route(whep, () => {});
  await page.goto(`/cameras/${fileCamera}/live`);
  await expect(page.getByRole("status")).toContainText("Chargement de la caméra...");
  await checkState(page, "ecr-005-loading");
  releaseCamera();
  await expect(status(page)).toContainText("Connexion au flux...");
  await checkState(page, "ecr-005-connecting");
});

test("ECR-005 error: a refused read renews the token once, then « Accès au flux refusé »", async ({ page }) => {
  let posts = 0;
  await page.route(whep, (route) => {
    posts++;
    return route.fulfill({ status: 401, headers: cors });
  });
  await page.goto(`/cameras/${fileCamera}/live`);
  await expect(page.getByRole("alert")).toContainText("Accès au flux refusé");
  await expect(page.getByRole("link", { name: "Retour aux caméras" })).toBeVisible();
  await checkState(page, "ecr-005-denied");
  expect(posts).toBe(2);
});

test("ECR-005 empty: a camera disabled during the session is refused, then said disabled", async ({ page }) => {
  let details = 0;
  await page.route(whep, (route) => route.fulfill({ status: 401, headers: cors }));
  await page.route(`**/api/v1/cameras/${fileCamera}`, async (route) => {
    const response = await route.fetch();
    const camera = await response.json();
    await route.fulfill({ response, json: details++ === 0 ? camera : { ...camera, is_enabled: false } });
  });
  await page.goto(`/cameras/${fileCamera}/live`);
  await expect(page.getByRole("heading", { level: 2, name: "Caméra désactivée" })).toBeVisible();
  await expect(status(page)).toHaveText("Caméra désactivée");
  expect(details).toBe(2);
  await checkState(page, "ecr-005-disabled-during-session");
});

test("ECR-005 error: a failing server loses the connection and counts down to the next attempt", async ({ page }) => {
  await page.route(whep, (route) => route.fulfill({ status: 500, headers: cors }));
  await page.goto(`/cameras/${fileCamera}/live`);
  await expect(page.getByRole("heading", { level: 2, name: "Connexion au flux perdue" })).toBeVisible();
  // a hidden tab stops the countdown, which keeps the state on screen for the checks
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.getByText(/Nouvelle tentative dans \d+ secondes?\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Réessayer maintenant" })).toBeVisible();
  await checkState(page, "ecr-005-lost");
});

test("ECR-005 error: the camera cannot be loaded", async ({ page }) => {
  await page.route(`**/api/v1/cameras/${fileCamera}`, (route) =>
    route.fulfill({ status: 503, contentType: "application/problem+json", body: JSON.stringify({ type: "about:blank", title: "Service Unavailable", status: 503 }) }),
  );
  await page.goto(`/cameras/${fileCamera}/live`);
  // two retries with back-off for a 5xx before the alert
  await expect(page.getByRole("alert")).toContainText("Les informations de la caméra n'ont pas pu être chargées.", { timeout: 10_000 });
  await checkState(page, "ecr-005-load-error");
});

test("ECR-005 empty: a camera that does not exist or is not granted", async ({ page }) => {
  await page.goto("/cameras/999999999/live");
  await expect(page.getByRole("heading", { level: 1, name: "Caméra introuvable" })).toBeFocused();
  await expect(page.getByRole("link", { name: "Retour aux caméras" })).toBeVisible();
  await checkState(page, "ecr-005-not-found");
});
