import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { expect, test } from "vitest";
import { camera } from "@/features/cameras/fixtures";
import { renderRoutes } from "@/test/render";
import { server } from "@/test/server";
import { LivePage } from "./LivePage";

test("a camera the person cannot see reads as inaccessible, not as another camera", async () => {
  server.use(http.get("*/api/v1/cameras", () => HttpResponse.json({ items: [camera()], next_cursor: null })));
  renderRoutes([{ path: "/live/:cameraId", element: <LivePage /> }], { path: "/live/7" });
  expect(await screen.findByRole("heading", { name: "Caméra inaccessible" })).toBeInTheDocument();
  expect(screen.queryByLabelText(/Flux annoté de/)).not.toBeInTheDocument();
});
