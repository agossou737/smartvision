import { z } from "zod";

// Test cameras created through the real API as the dev `admin` (who is granted what it creates).
// Idempotent: a code that already exists answers 409 and is left as it is. Fake hosts only.
const keycloakToken = "http://127.0.0.1:8180/realms/smart-vision/protocol/openid-connect/token";
const camerasUrl = "http://127.0.0.1:8001/api/v1/cameras";

export const testCameras = [
  { code: "QA-ENTREE-NORD", name: "Entrée nord", source_type: "RTSP", source_url: "rtsp://cam.test.invalid:8554/entree", location: "Portail principal, côté boulevard" },
  { code: "QA-PARKING-SUD", name: "Parking sud", source_type: "RTSP", source_url: "rtsp://cam.test.invalid/parking", location: "Niveau -1" },
  { code: "QA-QUAI-3", name: "Quai de chargement 3", source_type: "FILE", source_url: "/srv/test-videos/quai.mp4", location: null },
];

async function devToken(account = "admin") {
  const response = await fetch(keycloakToken, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "password", client_id: "smart-vision-dev-cli", username: account, password: `dev-${account}` }),
  });
  if (!response.ok) throw new Error(`${account} token refused: ${response.status}`);
  return z.object({ access_token: z.string() }).parse(await response.json()).access_token;
}

const cameraPage = z.object({ items: z.array(z.object({ id: z.number(), code: z.string(), is_enabled: z.boolean() })) });

async function listCameras(token: string) {
  return cameraPage.parse(await (await fetch(`${camerasUrl}?limit=200`, { headers: { Authorization: `Bearer ${token}` } })).json()).items;
}

/** The id of a camera the dev admin can see, found by its code. */
export async function cameraIdOf(code: string) {
  const camera = (await listCameras(await devToken())).find((c) => c.code === code);
  if (!camera) throw new Error(`no camera ${code}`);
  return camera.id;
}

/** Deletes for good a camera that a form proof created, so the next run can create it again. */
export async function removeCamera(code: string) {
  const token = await devToken("super-admin");
  const camera = (await listCameras(token)).find((c) => c.code === code);
  if (!camera) return;
  const removed = await fetch(`${camerasUrl}/${camera.id}?permanent=true`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
  if (removed.status !== 204) throw new Error(`removing ${code}: ${removed.status}`);
}

/** Creates the missing test cameras and re-enables any that a previous run left disabled. */
export async function ensureTestCameras() {
  const token = await devToken();
  const headers = { Authorization: `Bearer ${token}`, "content-type": "application/json" };
  for (const camera of testCameras) {
    const created = await fetch(camerasUrl, { method: "POST", headers, body: JSON.stringify(camera) });
    if (created.status !== 201 && created.status !== 409) throw new Error(`creating ${camera.code}: ${created.status}`);
  }
  for (const item of await listCameras(token)) {
    if (testCameras.some((c) => c.code === item.code) && item.is_enabled === false) {
      await fetch(`${camerasUrl}/${item.id}`, { method: "PATCH", headers, body: JSON.stringify({ is_enabled: true }) });
    }
  }
}
