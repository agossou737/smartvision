import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, test } from "vitest";
import { server } from "@/test/server";
import { api, setTokenSource, unwrap } from "./client";
import { ApiError } from "./problems";

const seen: (string | null)[] = [];
beforeEach(() => server.use(
  http.get("*/api/v1/me", ({ request }) => {
    seen.push(request.headers.get("Authorization"));
    return HttpResponse.json({ username: "op" });
  }),
));
afterEach(() => { seen.length = 0; });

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
