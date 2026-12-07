import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { expect, test } from "vitest";
import { renderRoutes } from "@/test/render";
import { server } from "@/test/server";
import { CameraForm } from "./CameraForm";
import { camera } from "./fixtures";

const routes = [
  { path: "/cameras/new", element: <CameraForm /> },
  { path: "/cameras/:cameraId", element: <CameraForm /> },
  { path: "/cameras", element: <p>list</p> },
];

async function fillNew(sourceUrl: string) {
  await userEvent.type(screen.getByLabelText("Code"), "cam-1");
  await userEvent.type(screen.getByLabelText("Nom"), "Entrée");
  await userEvent.type(screen.getByLabelText("Adresse du flux"), sourceUrl);
}

test("a 422 on the source check (field body) lands under the source field", async () => {
  server.use(http.post("*/api/v1/cameras", () => HttpResponse.json(
    { title: "Unprocessable Content", status: 422, errors: [{ field: "body", rule: "value_error", message: "Value error, invalid port in the RTSP URL" }] },
    { status: 422 },
  )));
  renderRoutes(routes, { path: "/cameras/new", roles: ["ADMIN"] });
  await fillNew("rtsp://10.0.0.5:99999/live");
  await userEvent.click(screen.getByRole("button", { name: "Créer la caméra" }));
  expect(await screen.findByText("Le serveur refuse cette adresse : vérifiez le schéma, l'hôte et le port.")).toBeInTheDocument();
  expect(screen.getByLabelText("Adresse du flux")).toHaveAttribute("aria-invalid", "true");
});

test("a FILE path with .. is refused before submission", async () => {
  let posted = false;
  server.use(http.post("*/api/v1/cameras", () => { posted = true; return HttpResponse.json(camera()); }));
  renderRoutes(routes, { path: "/cameras/new", roles: ["ADMIN"] });
  await userEvent.click(screen.getByRole("combobox", { name: "Type de source" }));
  await userEvent.click(await screen.findByRole("option", { name: "Fichier MP4" }));
  await fillNew("../x.mp4");
  await userEvent.click(screen.getByRole("button", { name: "Créer la caméra" }));
  expect(await screen.findByText("Un chemin relatif vers un fichier .mp4, sans « .. ».")).toBeInTheDocument();
  expect(posted).toBe(false);
});

test("editing never prefills the source and an empty value keeps it", async () => {
  let body: Record<string, unknown> = {};
  server.use(
    http.get("*/api/v1/cameras/3", () => HttpResponse.json(camera())),
    http.patch("*/api/v1/cameras/3", async ({ request }) => { body = (await request.json()) as Record<string, unknown>; return HttpResponse.json(camera()); }),
  );
  renderRoutes(routes, { path: "/cameras/3", roles: ["ADMIN"] });
  const source = await screen.findByLabelText(/Adresse du flux/);
  expect(source).toHaveValue("");
  await userEvent.clear(screen.getByLabelText("Nom"));
  await userEvent.type(screen.getByLabelText("Nom"), "Visiteurs");
  await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
  await screen.findByText("list");
  expect(body.name).toBe("Visiteurs");
  expect(body).not.toHaveProperty("source_url");
});

test("the connection test reports the received tracks", async () => {
  server.use(
    http.get("*/api/v1/cameras/3", () => HttpResponse.json(camera())),
    http.post("*/api/v1/cameras/3/test", () => HttpResponse.json({ ready: true, tracks: ["H264"], detail: null })),
  );
  renderRoutes(routes, { path: "/cameras/3", roles: ["ADMIN"] });
  await userEvent.click(await screen.findByRole("button", { name: "Tester la connexion" }));
  expect(await screen.findByText("Flux reçu : H264")).toBeInTheDocument();
});

test("a connection test without stream says so in words", async () => {
  server.use(
    http.get("*/api/v1/cameras/3", () => HttpResponse.json(camera())),
    http.post("*/api/v1/cameras/3/test", () => HttpResponse.json({ ready: false, tracks: [], detail: "no stream received yet" })),
  );
  renderRoutes(routes, { path: "/cameras/3", roles: ["ADMIN"] });
  await userEvent.click(await screen.findByRole("button", { name: "Tester la connexion" }));
  expect(await screen.findByText("Aucun flux reçu pour l'instant.")).toBeInTheDocument();
});

test("a conflict shows the server detail", async () => {
  server.use(http.post("*/api/v1/cameras", () => HttpResponse.json({ title: "Conflict", status: 409, detail: "camera code cam-1 already exists" }, { status: 409 })));
  renderRoutes(routes, { path: "/cameras/new", roles: ["ADMIN"] });
  await fillNew("rtsp://10.0.0.5:554/live");
  await userEvent.click(screen.getByRole("button", { name: "Créer la caméra" }));
  expect(await screen.findByText("camera code cam-1 already exists")).toBeInTheDocument();
  expect(screen.getByText("Conflit avec l'état actuel")).toBeInTheDocument();
});
