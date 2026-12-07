import { expect, test } from "vitest";
import { toApiError } from "./problems";

// The backend joins FastAPI's loc: "body.source_url", or "body" for a model validator.
test("a 422 problem maps its field errors without the body prefix", () => {
  const body = { title: "Unprocessable Content", status: 422, errors: [{ field: "body.source_url", rule: "pattern", message: "bad url" }, { field: "body", rule: "value_error", message: "bad source" }] };
  const error = toApiError(new Response(null, { status: 422 }), body);
  expect(error.status).toBe(422);
  expect(error.fieldErrors).toEqual({ source_url: "bad url", body: "bad source" });
});

test("a problem gets a French title from its status and keeps the server detail", () => {
  const error = toApiError(new Response(null, { status: 409 }), { title: "Conflict", status: 409, detail: "camera code cam-1 already exists" });
  expect(error.title).toBe("Conflit avec l'état actuel");
  expect(error.detail).toBe("camera code cam-1 already exists");
  expect(toApiError(new Response(null, { status: 404 }), { title: "Not Found", status: 404 }).title).toBe("Introuvable ou inaccessible");
});

test("a 503 problem keeps its detail", () => {
  const body = { title: "Service Unavailable", status: 503, detail: "no frame received yet" };
  expect(toApiError(new Response(null, { status: 503 }), body).detail).toBe("no frame received yet");
});

test("a non JSON 502 gets the translated unavailable title", () => {
  const error = toApiError(new Response(null, { status: 502 }), "<html>Bad Gateway</html>");
  expect(error.status).toBe(502);
  expect(error.title).toBe("Service indisponible");
  expect(error.fieldErrors).toEqual({});
});

test("queries retry server failures but not refusals", async () => {
  const { retryUnlessRefused, ApiError } = await import("./problems");
  expect(retryUnlessRefused(0, new ApiError({ status: 404, title: "x" }))).toBe(false);
  expect(retryUnlessRefused(0, new ApiError({ status: 403, title: "x" }))).toBe(false);
  expect(retryUnlessRefused(0, new ApiError({ status: 503, title: "x" }))).toBe(true);
  expect(retryUnlessRefused(3, new ApiError({ status: 0, title: "x" }))).toBe(false);
});
