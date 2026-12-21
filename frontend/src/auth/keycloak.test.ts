import { beforeEach, describe, expect, it, vi } from "vitest";
import { getToken, initAuth, sessionExpired } from "./keycloak";

const kc = vi.hoisted(() => ({
  init: vi.fn(),
  updateToken: vi.fn(),
  clearToken: vi.fn(),
  token: "token-1",
  loginRequired: true,
  onAuthLogout: (): void => {},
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

  it("reports the expired session once and stops refreshing when keycloak drops the session", async () => {
    // keycloak-js clears the token on a 400 refresh (session ended), which calls onAuthLogout
    kc.updateToken.mockImplementation(async () => {
      kc.onAuthLogout();
      throw new Error("refresh refused");
    });
    await initAuth();
    const listener = vi.fn();
    const unsubscribe = sessionExpired.subscribe(listener);
    await expect(Promise.all([getToken(), getToken()])).rejects.toThrow();
    await expect(getToken()).rejects.toThrow();
    expect(kc.updateToken).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(sessionExpired.get()).toBe(true);
    unsubscribe();
  });

  it("keeps the session on a transient Keycloak failure and retries on the next request", async () => {
    kc.updateToken.mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce(true);
    await initAuth();
    await expect(getToken()).rejects.toThrow("network");
    expect(sessionExpired.get()).toBe(false);
    expect(await getToken()).toBe("token-1");
    expect(kc.updateToken).toHaveBeenCalledTimes(2);
  });

  it("forces a renewal when asked, whatever the token's remaining life", async () => {
    kc.updateToken.mockResolvedValue(true);
    await initAuth();
    expect(await getToken(true)).toBe("token-1");
    expect(kc.updateToken).toHaveBeenCalledWith(-1);
  });
});
