import { expect, test } from "vitest";
import { toApiError } from "./problems";

test("a 422 problem maps its field errors", () => {
  const body = { title: "Unprocessable Content", status: 422, errors: [{ field: "source_url", rule: "pattern", message: "bad url" }] };
  const error = toApiError(new Response(null, { status: 422 }), body);
  expect(error.status).toBe(422);
  expect(error.title).toBe("Unprocessable Content");
  expect(error.fieldErrors.source_url).toBe("bad url");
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
