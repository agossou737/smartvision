# Frontend (phase 9) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Smart Vision web interface (`frontend/`) on the real API: Keycloak login, dashboard, live video, cameras, zone editor, AI configuration, history, alerts, users and audit.

**Architecture:** A Vite React app with one folder per feature (`src/features/<feature>/`). Server data goes through a client generated from the backend's OpenAPI document and TanStack Query; only live WebSocket state and display preferences live in Zustand. Video is WebRTC (WHEP) on MediaMTX with an HLS fallback, reached through the Vite proxy. The backend gains one endpoint, a camera snapshot for thumbnails and the zone editor.

**Tech Stack:** Node 22, pnpm 12, React 19, TypeScript strict, Vite, Tailwind CSS v4, shadcn/ui (radix, nova), React Router, TanStack Query, Zustand, react-i18next, zod and react-hook-form, keycloak-js, hls.js, openapi-typescript and openapi-fetch, Vitest, Testing Library, MSW, Playwright with axe. Backend: FastAPI (existing).

**Spec:** `docs/01-analyse-fonctionnelle.md` (F6, F7, F8), `docs/architecture/ui.md` (sections 0 to 3), approved mockups `docs/architecture/mockups/ECR-001-tableau-de-bord.html` and `ECR-002-direct.html`, decisions Q1 to Q11 of the phase 9 grilling (recorded below).

## Global Constraints

- ASIN front-end rules FE-1 to FE-7 (`~/.claude/asin-harness/harness-engineering-0.12.0/rules/frontend.md`) and the `asin-harness:ui` skill, applied as written; each screen ends with its five proofs (`ui/references/verification.md`).
- Decisions: Q1 screens on the real API with empty states, statistics and vehicle counters in phase 10; Q2 generated client plus TanStack Query, Zustand only for live state and preferences; Q3 `src/features/<feature>/`; Q4 `GET /api/v1/cameras/{id}/snapshot`, JPEG, frame from `cam_N` grabbed by the backend, cached 10 s; Q5 WHEP with `Authorization: Bearer`, HLS fallback, Vite proxy for `/api`, `/ws`, `/stream`, token in memory through keycloak-js; Q6 ASIN theme, light and dark, state colours green PARKED, purple DRIVING, orange STOPPED, grey UNKNOWN; Q7 no statistics screen; Q8 zone editor: click to add points, close on the first point, drag points, delete, type and parent zone, unavailable space, normalised 0 to 1, no snapping, no undo; Q9 navigation by role, the API stays the authority; Q10 Vitest, Testing Library, MSW, Playwright journeys on the real stack; Q11 mockups approved.
- User text in French through i18n, keys `<domain>.<element>`, `fr` source and `en` mirror prefixed `[en] ` (ui rule 5; overrides the "no i18n framework" part of Q6, see Ruling R1).
- Dev port 5174 with `strictPort` (ui setup rule; 5173 is shared), written into the Keycloak realm and MediaMTX origins.
- Identifiers in English; no `any`, no `as` to silence the compiler; no `fetch` outside `src/api/`; no token in `localStorage` or `sessionStorage`; no credential in a `VITE_*` variable.
- Never a request outside the perimeter: fonts from fontsource packages, no CDN.
- Commits: Conventional Commits, English, no attribution lines.

## Rulings carried into the plan

- **R1, i18n.** ASIN ui rule 5 is a floor the project cannot relax without an explicit derogation; Q6's "French only" stands for the copy, react-i18next with an `en` mirror is still installed. Cost if wrong: one extra JSON file per domain.
- **R2, "avec ou sans annotations".** Humans may never read the raw stream (phase 8, Q5), so the live view has no annotations toggle in phase 9; the mockup's toggle is dropped. A clean annotated-free path would need the engine to publish a second stream; noted for phase 10.
- **R3, live event feed.** The WebSocket only pushes `ALERT_UPDATED` until phase 10; the feed of ECR-002 and the vehicle counters of ECR-001 are built against the documented message shape `{"type": "VEHICLE_<STATE>", ...}` of docs/02 §2.4, and show their empty state until the engine events arrive.
- **R4, counting lines.** The backend has `/lines`; the zone editor of phase 9 covers zones and spaces only (Q8). Lines come with entry and exit counts in phase 10.

## Review Focus

1. Token expiry during a long session: an API call, the WebSocket and a running video keep working after the 5 min access token renews; a failed renewal sends the person back to login instead of showing broken screens. Test in Task 3 and Task 4.
2. A camera whose annotated stream does not exist yet (no worker) or is refused: the player shows the stream state in words and retries, never a black box. Test in Task 7.
3. A person who loses a camera grant while viewing it: 404 from the API and 403 from MediaMTX end in "Caméra inaccessible", not an endless spinner. Test in Task 7 and Task 5.
4. Polygons dragged outside the image or with fewer than 3 points: coordinates are clamped to 0..1 and saving is refused below 3 points with a field message. Test in Task 6.
5. Validation errors from the API (`errors[].field`) land on their form field, other problems in an Alert with the server's `detail`. Test in Task 3 (mapper) and Task 5 (camera form).

---

### Task 1: Backend snapshot endpoint and dev wiring

**Files:**
- Create: `backend/app/services/snapshots.py`
- Modify: `backend/app/api/v1/cameras.py`, `backend/app/main.py`, `infra/keycloak/smart-vision-realm.json`, `infra/mediamtx/mediamtx.yml`, `backend/app/core/settings.py` (default `cors_origins`)
- Test: `backend/tests/test_snapshots.py`

**Interfaces:**
- Produces: `GET /api/v1/cameras/{camera_id}/snapshot` → `200 image/jpeg`, `404` inaccessible, `409` disabled, `503` no frame (problem+json `detail: "no frame received yet"`). `Cache-Control: private, max-age=10`.
- Produces: `app.state.grab_frame: Callable[[str], Awaitable[bytes | None]]`, default `grab_rtsp_frame(url)` running `ffmpeg -hide_banner -loglevel error -rtsp_transport tcp -i <url> -frames:v 1 -f image2 -c:v mjpeg pipe:1` with a 10 s timeout; URL `rtsp://ai-engine:<read ticket>@127.0.0.1:8554/cam_N` (ticket from `stream_tickets.issue`, the hook accepts it).
- Produces: `SnapshotCache` (per camera id, 10 s, in `app.state.snapshots`).

- [ ] **Step 1: failing tests** in `test_snapshots.py`, with `app.state.grab_frame` replaced by a fake counting calls:
  - `test_a_granted_operator_gets_a_jpeg`: 200, `content-type: image/jpeg`, body equals the fake bytes.
  - `test_snapshots_are_cached_ten_seconds`: two calls, one grab; with the cache clock advanced by 11 s, a second grab.
  - `test_no_frame_is_503_and_not_cached`, `test_a_disabled_camera_is_409`, `test_an_ungranted_operator_gets_404`.
  - `test_the_grab_url_uses_a_read_ticket_for_the_raw_path`: the fake receives a URL matching `^rtsp://ai-engine:\d+\.r\.\d+\.[A-Za-z0-9_-]+@127\.0\.0\.1:8554/cam_\d+$`.
- [ ] **Step 2:** run `.venv/bin/pytest -q tests/test_snapshots.py`; expected: 404 on the route.
- [ ] **Step 3:** implement; reader roles: every role with access to the camera (`camera_for`).
- [ ] **Step 4:** run the whole backend suite; expected all green (163 plus the new ones).
- [ ] **Step 5:** dev wiring: realm `smart-vision-frontend` `redirectUris` `http://localhost:5174/*`, `webOrigins` `http://localhost:5174`, applied to the running Keycloak with `kcadm.sh update clients/<id>` (the realm file is imported only on first start); MediaMTX `hlsAllowOrigins` and `webrtcAllowOrigins` `http://localhost:5174`; `cors_origins` default `["http://localhost:5174"]`. Check: `curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer <operator>" http://127.0.0.1:8001/api/v1/cameras/3/snapshot` → 200 with camera-sim and the API running.
- [ ] **Step 6:** commit `feat(backend): add camera snapshot endpoint`.

### Task 2: Frontend scaffold

**Files:** `frontend/` (Vite React TS template), `frontend/vite.config.ts`, `frontend/src/index.css`, `frontend/src/styles/theme.css` (already copied), `frontend/src/styles/states.css` (already written), `frontend/src/i18n.ts`, `frontend/src/locales/{fr,en}/{common,errors,rules}.json`, `frontend/src/lib/inputs.ts` and its test, `frontend/src/api/schema.d.ts` (generated), `frontend/scripts/{export-openapi.sh,responsive-check.mjs,i18n-check.mjs}`, `frontend/playwright.config.ts`, `frontend/tests/a11y/_template.spec.example.ts`, `frontend/.gitignore`, `frontend/src/main.tsx`, `frontend/src/app/App.tsx`.

**Interfaces:**
- Produces: alias `@/` → `src/`; `pnpm dev` on 5174; Vite proxy `/api` → `http://127.0.0.1:8001`, `/ws` → `ws://127.0.0.1:8001` (ws), `/stream` → `http://127.0.0.1:8889` (WHEP, path rewrite `/stream/` → `/`), `/hls` → `http://127.0.0.1:8888` (rewrite `/hls/` → `/`).
- Produces: scripts `dev`, `build`, `test` (vitest run), `typecheck` (`tsc -b --noEmit`), `api:generate` (`openapi-typescript src/api/openapi.json -o src/api/schema.d.ts`), `api:export` (writes `src/api/openapi.json` from `backend/.venv/bin/python -c "import json; from app.main import create_app; print(json.dumps(create_app().openapi()))"`), `i18n:check`, `e2e` (playwright).
- Produces: `paths` type from `@/api/schema`; `QueryClientProvider` mounted in `main.tsx`.

- [ ] **Step 1:** every line of the ui skill's "Setup, once per project" checklist, in order, ticked in the task report (Tailwind v4 via `asin-harness:tailwind-v4-responsive`, alias, port, shadcn init with the React CLI line, `components.json` font key removed, theme import and font swap to Public Sans and IBM Plex Mono, `states.css` imported after `theme.css` and its tokens exposed in `@theme inline` as `--color-state-parked` and so on, i18n, `inputs.ts` with its 11 tests, TanStack Query, `.gitignore`, generated client from the exported `openapi.json`, Playwright with chromium, `i18n-check`).
- [ ] **Step 2:** a smoke test `src/app/App.test.tsx` `renders the product name` (Testing Library, text from `common.json` key `app.name` = "Smart Vision"); run `pnpm test`, then `pnpm typecheck`, `pnpm build`, and the theme checks of the setup line (`--primary` two oklch values, `Public Sans Variable` at least 2).
- [ ] **Step 3:** commit `build(frontend): scaffold vite react app with asin theme`.

### Task 3: Authentication, API layer and application shell

**Files:** `src/features/auth/{keycloak.ts,AuthProvider.tsx,useSession.ts,AccessDenied.tsx}`, `src/api/{client.ts,problems.ts,mappers.ts}`, `src/app/{router.tsx,AppShell.tsx,navigation.ts}`, `src/components/RouteError.tsx`, tests next to each.

**Interfaces:**
- Produces: `type Role = "SUPER_ADMIN" | "ADMIN" | "SUPERVISOR" | "OPERATOR"`; `useSession(): { user: { username: string; displayName: string; roles: Role[] }; token(): Promise<string>; logout(): void }`. `token()` calls `keycloak.updateToken(30)`; a failed renewal calls `keycloak.login()`.
- Produces: `api` = `createClient<paths>({ baseUrl: "" })` with a middleware adding `Authorization: Bearer <await token()>`; `ApiError { status: number; title: string; detail?: string; fieldErrors: Record<string, string> }`; `toApiError(response: Response, body: unknown): ApiError` mapping RFC 9457 and `errors[].field`.
- Produces: `navigationFor(roles: Role[]): NavItem[]` (`NavItem { to: string; labelKey: string; badge?: "openAlerts" }`), order and roles from `ui.md` section 2; `canWrite(roles)` = ADMIN or SUPER_ADMIN; `isSuperAdmin(roles)`.
- Produces: routes of `ui.md` section 1, one `ErrorBoundary` (`RouteError`) per route, lazy feature screens.

- [ ] **Step 1: failing tests:**
  - `navigation.test.ts`: `navigationFor(["OPERATOR"])` → `["/", "/live", "/cameras", "/history", "/alerts"]`; ADMIN adds `/settings/ai`; SUPER_ADMIN adds `/settings/ai`, `/users`, `/audit`.
  - `problems.test.ts`: a 422 body `{"title":"Unprocessable Content","status":422,"errors":[{"field":"source_url","rule":"pattern","message":"..."}]}` → `fieldErrors.source_url` set; a 503 → `detail` kept; a non-JSON 502 → title "Service indisponible" from `errors.json`.
  - `client.test.ts` (MSW): the Bearer header is sent; when `token()` rejects, no request leaves and the error is an `ApiError` status 401.
  - `AppShell.test.tsx`: the sidebar shows the user's display name and role label, the Alerts badge appears only when the count is above 0.
- [ ] **Step 2:** run them, expected failures on missing modules.
- [ ] **Step 3:** implement; `keycloak-js` with `onLoad: "login-required"`, `pkceMethod: "S256"`, `checkLoginIframe: false`, url `http://127.0.0.1:8180`, realm `smart-vision`, client `smart-vision-frontend` (public values, written in `src/features/auth/keycloak.ts`, not secrets); a token without any Smart Vision role renders `AccessDenied`. Theme toggle in the sidebar footer stored in Zustand `usePreferences` (persisted: theme only).
- [ ] **Step 4:** tests green, `pnpm typecheck`, `pnpm build`.
- [ ] **Step 5:** commit `feat(frontend): add keycloak login, api client and app shell`.

### Task 4: Live connection (WebSocket)

**Files:** `src/features/live-state/{socket.ts,useLiveStore.ts,LiveProvider.tsx}` and tests.

**Interfaces:**
- Consumes: `useSession().token()`.
- Produces: `connectEvents({ url, token, onMessage, onStatus }): { subscribe(cameraIds: number[]): void; close(): void }`. Protocol of `backend/README.md`: send `{"type":"auth","token"}` first, wait `ready`, then `subscribe`; reconnect with backoff 1, 2, 4, 8, 16, 30 s; on close codes 4401 and 1013 fetch a fresh token before reconnecting; 4403 stops and reports `forbidden`. Before the token's `exp`, reconnect with a new token (the server closes at `exp`).
- Produces: `useLiveStore` (Zustand): `status: "connecting" | "open" | "closed" | "forbidden"`, `alertUpdates(alert)` invalidating TanStack queries `["alerts"]`, `vehicleEvents: VehicleEvent[]` (last 100 per camera, R3).

- [ ] **Step 1: failing tests** with a fake WebSocket class: auth message sent first; `subscribe` only after `ready`; reconnect waits 1 then 2 s (fake timers); 4401 triggers `token()` again; an `ALERT_UPDATED` message invalidates `["alerts"]`.
- [ ] **Step 2 to 4:** red, implement, green; `pnpm typecheck`.
- [ ] **Step 5:** commit `feat(frontend): add live websocket connection`.

### Task 5: Cameras (ECR-003, ECR-004)

**Files:** `src/features/cameras/{CamerasPage.tsx,CameraForm.tsx,CameraThumbnail.tsx,queries.ts,schema.ts}` and tests; locales `cameras.*`.

**Interfaces:**
- Consumes: `api`, `ApiError`, `canWrite`.
- Produces: `useCameras(filters)`, `useCamera(id)`, `useSnapshot(id): { url: string | null; state: "loading" | "ready" | "unavailable" }` (blob URL from the authenticated snapshot, revoked on unmount, refetched every 30 s on the list); `cameraSchema` (zod): code `^[A-Za-z0-9_-]{1,40}$`, name 1..120, source type `RTSP | FILE` (WEBCAM absent, phase 8), RTSP `^rtsps?://`, FILE relative `.mp4` mirroring backend `FILE_SOURCE`.
- Produces: screens per pattern 3 (table on desktop, cards under 768 px), status badge with dot and word, actions in a `DropdownMenu` (Modifier, Tester la connexion, Désactiver or Activer, Zones, Supprimer for SUPER_ADMIN with `AlertDialog`). The connection test shows `ready`, `tracks` and `detail` of `POST /test` in words.

- [ ] **Step 1: failing tests** (MSW): list shows each camera's name and status label; empty list shows "Aucune caméra" and the create action only for ADMIN; operator sees no actions; form: a 422 on `source_url` lands under that field; a FILE path `../x.mp4` is refused before submission; the source URL is never prefilled when editing (the API does not return it, phase 7) and an empty value keeps the current source; test connection shows "Flux reçu : H264".
- [ ] **Step 2 to 4:** red, implement, green.
- [ ] **Step 5:** five proofs for ECR-003 and ECR-004 (needs the dev server for the responsive check), output pasted in the task report.
- [ ] **Step 6:** commit `feat(frontend): add camera list and form`.

### Task 6: Zone editor (ECR-005)

**Files:** `src/features/zones/{ZonesPage.tsx,PolygonCanvas.tsx,geometry.ts,queries.ts}` and tests; locales `zones.*`.

**Interfaces:**
- Consumes: `useSnapshot(id)`, layout endpoints `/zones`, `/spaces`.
- Produces (pure, `geometry.ts`): `toNormalized(px: Point, box: Size): Point` clamped to [0, 1]; `toPixels(p: Point, box: Size): Point`; `isClosingClick(points: Point[], click: Point, box: Size, radiusPx = 10): boolean`; `movePoint(points, index, to): Point[]`; `canSave(points): boolean` (3 points or more). `Point = [number, number]`, the API's polygon format.
- Produces: an SVG layer over the snapshot (`viewBox` in pixels of the displayed image), zones drawn with their type colour from tokens, spaces in `--space-*`; side list of zones and spaces with type `Select`, parent zone `Select`, "Indisponible" `Switch`, Supprimer with `AlertDialog`; keyboard: points focusable, arrow keys move by 1 % (a11y, no drag-only operation, WCAG 2.5.7).

- [ ] **Step 1: failing tests:** geometry (clamp outside the image to 0 and 1, close on the first point within 10 px, `canSave` false at 2 points); page (MSW): saving a 2-point polygon shows the field message "Au moins 3 points"; arrow key moves a focused point by 0.01; a saved zone sends the normalised polygon.
- [ ] **Step 2 to 4:** red, implement, green.
- [ ] **Step 5:** five proofs for ECR-005.
- [ ] **Step 6:** commit `feat(frontend): add zone and space editor`.

### Task 7: Video player and live view (ECR-002)

**Files:** `src/features/live/{LivePage.tsx,VideoPlayer.tsx,whep.ts,hls.ts,EventFeed.tsx}` and tests; locales `live.*`.

**Interfaces:**
- Consumes: `useSession().token()`, `useLiveStore`, `useCameras`, spaces endpoint.
- Produces: `startWhep(url: string, token: string, video: HTMLVideoElement): Promise<{ close(): void }>` (recvonly transceiver for video, POST SDP offer `application/sdp` with Bearer, answer applied; `/stream/cam_<id>_ai/whep`); `startHls(url, token, video)` with hls.js `xhrSetup` adding the Bearer (`/hls/cam_<id>_ai/index.m3u8`); `VideoPlayer({ cameraId })` states `connecting | playing | waiting-stream | forbidden | failed` with French messages from `ui.md` section 3, retry every 5 s while `waiting-stream`, WebRTC failure falls back to HLS and says so; a new token is fetched before each (re)connection.
- Produces: `LivePage`: camera `Select`, "Une caméra" or "Grille" (4 players, 2 by 2), Plein écran (Fullscreen API on the player), no annotations toggle (R2); rail with the camera's space counts and `EventFeed` (empty state "Aucun changement d'état reçu pour cette caméra", R3); state legend.

- [ ] **Step 1: failing tests:** `whep.test.ts` with a fake `RTCPeerConnection` and MSW: the offer is POSTed with `Content-Type: application/sdp` and the Bearer; a 404 resolves to `waiting-stream`, a 401 or 403 to `forbidden`; `VideoPlayer` shows "Le moteur IA n'a pas encore publié ce flux" and retries after 5 s (fake timers); a WebRTC failure starts HLS and shows "Lecture en HLS"; `EventFeed` renders `#004 en circulation` with "avant : arrêté" from a store event.
- [ ] **Step 2 to 4:** red, implement, green.
- [ ] **Step 5:** manual check on the real stack: camera-sim and the worker running, the player plays `cam_3_ai` in the browser pane over WebRTC; screenshot attached. Five proofs for ECR-002.
- [ ] **Step 6:** commit `feat(frontend): add live view with webrtc player`.

### Task 8: Dashboard (ECR-001)

**Files:** `src/features/dashboard/{DashboardPage.tsx,SpacesMap.tsx,summary.ts}` and tests; locales `dashboard.*`.

**Interfaces:**
- Consumes: `useCameras`, spaces and zones endpoints per accessible camera, alerts endpoint (`status` NEW and ACKNOWLEDGED), `useLiveStore`.
- Produces: `summarizeSpaces(spaces: Space[]): { free: number; occupied: number; unavailable: number; total: number; occupancyRate: number }` (rate over available spaces: occupied / (total - unavailable), 0 when none); `SpacesMap` grouped by camera and zone as in the approved mockup (free filled, occupied outlined, unavailable dashed, each cell with its label and an accessible name "S05 libre"); camera filter in the URL (`?camera=`); alerts table (3 newest open) and cameras list with status. No vehicle counter row until phase 10 (Q1).

- [ ] **Step 1: failing tests:** `summarizeSpaces` on 9 spaces with 2 unavailable and 4 occupied → free 3, rate 4/7; dashboard (MSW) shows "3 places libres sur 9"; with no space, the empty state "Aucune place définie. Dessinez-les dans l'éditeur de zones." with the link for ADMIN only; an alerts error shows an Alert inside the alerts card while the spaces block still renders.
- [ ] **Step 2 to 4:** red, implement, green.
- [ ] **Step 5:** five proofs for ECR-001; the screenshot at 1280 px is compared with the mockup.
- [ ] **Step 6:** commit `feat(frontend): add dashboard with spaces map`.

### Task 9: AI configuration (ECR-006)

**Files:** `src/features/ai-settings/{AiSettingsPage.tsx,schema.ts,queries.ts}` and tests; locales `aiSettings.*`.

**Interfaces:**
- Consumes: `GET/PUT /ai-configuration`, `GET/PUT /cameras/{id}/ai-configuration`, `/history`.
- Produces: one form for global and per-camera scopes, fields and bounds copied from `backend/app/schemas/ai_configurations.py` (confidence 0..1 exclusive, image size 320..1920 multiple of 32, analysis fps 0..30, classes among car, motorcycle, bus, truck, behaviour thresholds with `still_speed < move_speed`); the effective source ("caméra", "globale", "par défaut") and version shown; version history as a table.

- [ ] **Step 1: failing tests:** `still_speed` 0.3 with `move_speed` 0.25 shows the message under `still_speed`; image size 650 refused; saving sends the full configuration and the page shows "Version 3"; an operator gets the read-only view.
- [ ] **Step 2 to 4:** red, implement, green. Five proofs.
- [ ] **Step 5:** commit `feat(frontend): add ai configuration screen`.

### Task 10: History (ECR-007)

**Files:** `src/features/history/{HistoryPage.tsx,SessionDetail.tsx,queries.ts}` and tests; locales `history.*`.

**Interfaces:**
- Consumes: `GET /sessions` (filters `camera_id`, `category`, `state`, `from`, `to`, cursor), `GET /sessions/{id}`, `GET /events?session_id=`.
- Produces: filters and cursor in the URL (`useSearchParams`), table with identifier (`#004`, mono), category, camera, first and last seen, presence duration (`Intl.DurationFormat` if available, else minutes and seconds), state badge, events count; "Charger plus" with `next_cursor`; detail with the session's events as a timeline.

- [ ] **Step 1: failing tests:** filters round-trip through the URL; "Charger plus" requests `cursor=<next_cursor>`; empty with filters shows "Aucun véhicule pour ces filtres" and "Réinitialiser"; a duration of 3725 s reads "1 h 2 min 5 s".
- [ ] **Step 2 to 4:** red, implement, green. Five proofs.
- [ ] **Step 5:** commit `feat(frontend): add vehicle history`.

### Task 11: Alerts (ECR-008)

**Files:** `src/features/alerts/{AlertsPage.tsx,AlertDetail.tsx,queries.ts}` and tests; locales `alerts.*`.

**Interfaces:**
- Consumes: `GET /alerts`, `POST /alerts/{id}/acknowledge`, `POST /alerts/{id}/resolve`, `useLiveStore` (`ALERT_UPDATED`). The alert capture (`snapshot_path`) is produced by the engine in phase 10; until then the detail shows no image block.
- Produces: open count as the page's dominant figure (pattern 3); filters status and camera in the URL; one primary action per state ("Prendre en charge" for NEW, "Résoudre" for ACKNOWLEDGED); optimistic update rolled back on error; the sidebar badge count from the same query.

- [ ] **Step 1: failing tests:** acknowledging a NEW alert shows "Prise en charge" and sends one request; a 409 rolls the row back and shows the server `detail`; an `ALERT_UPDATED` message updates the row without reload.
- [ ] **Step 2 to 4:** red, implement, green. Five proofs.
- [ ] **Step 5:** commit `feat(frontend): add alerts screen`.

### Task 12: Users, rights and audit (ECR-009, ECR-010)

**Files:** `src/features/users/{UsersPage.tsx,CameraGrants.tsx,AuditPage.tsx,queries.ts}` and tests; locales `users.*`, `audit.*`.

**Interfaces:**
- Consumes: `GET /users`, `PUT /users/{id}/cameras` (`{"camera_ids": [...]}`), `GET /audit`.
- Produces: users table (name, role, cameras count); a `Sheet` with a checkbox list of cameras and one "Enregistrer les droits" action; audit table (time, actor, action, target, outcome, IP) with cursor pagination. Routes guarded: non SUPER_ADMIN gets `AccessDenied` (the API answers 403 anyway).

- [ ] **Step 1: failing tests:** saving grants sends the selected ids in order; an ADMIN visiting `/users` sees `AccessDenied`; audit "Charger plus" uses the cursor.
- [ ] **Step 2 to 4:** red, implement, green. Five proofs.
- [ ] **Step 5:** commit `feat(frontend): add users, camera rights and audit`.

### Task 13: End-to-end journeys and documentation

**Files:** `frontend/tests/e2e/{login.spec.ts,cameras.spec.ts,live.spec.ts,zones.spec.ts,alerts.spec.ts}`, `frontend/README.md`, `docs/02-architecture.md` (§2.3 frontend and §2.8 tree: generated client, features folders, no Axios), `docs/architecture/ui.md` (section 4 component table), `README.md`.

**Interfaces:**
- Consumes: the real stack (compose with `--profile sim`, API on 8001, worker on camera-sim), dev accounts of `backend/README.md` (passwords `dev-<name>`, development only, typed by Playwright into the local Keycloak page).

- [ ] **Step 1:** journeys: operator logs in and sees only granted cameras; admin creates a FILE camera and the connection test reads "Flux reçu"; admin draws a 4-point space and finds it on the dashboard; operator plays `cam_3_ai` (video `readyState >= 2` within 15 s); operator takes an alert in charge (alert inserted through the API seed helper of the e2e setup) and sees it update live; token expiry: Playwright `globalSetup` sets the `smart-vision-frontend` client attribute `access.token.lifespan` to 60 with `kcadm.sh` and `globalTeardown` removes it; the live journey stays 150 s on the page and asserts the video still plays and a navigation to `/alerts` loads its data (Review Focus 1).
- [ ] **Step 2:** run `pnpm e2e`; all pass.
- [ ] **Step 3:** docs; `pnpm i18n:check`, `pnpm typecheck`, `pnpm build`, `pnpm test`, backend suite.
- [ ] **Step 4:** commit `test(frontend): add end-to-end journeys` and `docs: document the frontend and phase 9 plan`.
