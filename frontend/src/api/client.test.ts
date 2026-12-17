import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, client } from "./client";

vi.mock("@/auth/keycloak", () => ({ getToken: async () => "token-1" }));

afterEach(() => {
  vi.unstubAllGlobals();
});

const respond = (status: number, body: unknown, type = "application/problem+json") =>
  vi.fn(async (request: Request) => {
    void request;
    return new Response(JSON.stringify(body), { status, headers: { "content-type": type } });
  });

describe("client", () => {
  it("sends the bearer token", async () => {
    const fetchMock = respond(200, { username: "adossou", roles: [] }, "application/json");
    vi.stubGlobal("fetch", fetchMock);
    await client.GET("/api/v1/me");
    expect(fetchMock.mock.calls[0]?.[0].headers.get("Authorization")).toBe("Bearer token-1");
  });

  it("turns a 422 problem into an ApiError with its field errors", async () => {
    vi.stubGlobal(
      "fetch",
      respond(422, {
        type: "about:blank",
        title: "Unprocessable Content",
        status: 422,
        detail: "request validation failed",
        errors: [
          { field: "body.code", rule: "string_pattern_mismatch", message: "String should match pattern" },
          { field: "body.fps", rule: "less_than_equal", message: "Input should be less than or equal to 240" },
        ],
      }),
    );
    const error = await client.GET("/api/v1/me").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 422,
      title: "Unprocessable Content",
      detail: "request validation failed",
      fieldErrors: { code: "string_pattern_mismatch", fps: "less_than_equal" },
    });
  });

  it("turns an error without a problem body into an ApiError carrying the status", async () => {
    vi.stubGlobal("fetch", respond(502, "<html>bad gateway</html>", "text/html"));
    await expect(client.GET("/api/v1/me")).rejects.toMatchObject({ status: 502, fieldErrors: {} });
  });
});
