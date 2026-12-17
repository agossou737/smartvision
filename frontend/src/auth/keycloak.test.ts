import { beforeEach, describe, expect, it, vi } from "vitest";
import { getToken, initAuth, sessionExpired } from "./keycloak";

const kc = vi.hoisted(() => ({
  init: vi.fn(),
  updateToken: vi.fn(),
  clearToken: vi.fn(),
  token: "token-1",
  loginRequired: true,
}));
vi.mock("keycloak-js", () => ({
  default: vi.fn(function () {
    return kc;
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  kc.init.mockResolvedValue(true);
});

describe("initAuth", () => {
  it("forces the login with PKCE and without the session iframe", async () => {
    await initAuth();
    expect(kc.init).toHaveBeenCalledWith({ onLoad: "login-required", pkceMethod: "S256", checkLoginIframe: false });
  });
});

describe("getToken", () => {
  it("refreshes the token once for two simultaneous requests", async () => {
    let finish: (refreshed: boolean) => void = () => {};
    kc.updateToken.mockReturnValue(new Promise<boolean>((resolve) => (finish = resolve)));
    await initAuth();
    const both = Promise.all([getToken(), getToken()]);
    finish(true);
    expect(await both).toEqual(["token-1", "token-1"]);
    expect(kc.updateToken).toHaveBeenCalledTimes(1);
    expect(kc.updateToken).toHaveBeenCalledWith(30);
  });

  it("reports the expired session once and stops refreshing", async () => {
    kc.updateToken.mockRejectedValue(new Error("refresh refused"));
    await initAuth();
    const listener = vi.fn();
    const unsubscribe = sessionExpired.subscribe(listener);
    await expect(Promise.all([getToken(), getToken()])).rejects.toThrow();
    await expect(getToken()).rejects.toThrow();
    expect(kc.updateToken).toHaveBeenCalledTimes(1);
    expect(kc.clearToken).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(sessionExpired.get()).toBe(true);
    unsubscribe();
  });
});
