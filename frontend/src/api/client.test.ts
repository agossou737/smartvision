import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { api, setTokenSource, unwrap } from "./client";
import { ApiError } from "./problems";

const seen: (string | null)[] = [];
const server = setupServer(
  http.get("*/api/v1/me", ({ request }) => {
    seen.push(request.headers.get("Authorization"));
    return HttpResponse.json({ username: "op" });
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => { seen.length = 0; server.resetHandlers(); });
afterAll(() => server.close());

test("the bearer token is sent", async () => {
  setTokenSource(async () => "abc");
  await unwrap(api.GET("/api/v1/me"));
  expect(seen).toEqual(["Bearer abc"]);
});

test("a failed token renewal sends nothing and raises a 401 ApiError", async () => {
  setTokenSource(() => Promise.reject(new Error("expired")));
  const failure = await unwrap(api.GET("/api/v1/me")).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ApiError);
  expect((failure as ApiError).status).toBe(401);
  expect(seen).toEqual([]);
});
