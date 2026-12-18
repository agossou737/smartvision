import Keycloak from "keycloak-js";

let keycloak: Keycloak | undefined;
let refresh: Promise<string> | undefined;
let expired = false;
const listeners = new Set<() => void>();

export const sessionExpired = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  get: () => expired,
};

export async function initAuth(): Promise<Keycloak> {
  const env = import.meta.env;
  // oidcProvider makes init fetch the discovery document, so an unreachable Keycloak fails here instead of redirecting to a dead page
  const kc = new Keycloak({
    clientId: env.VITE_KEYCLOAK_CLIENT_ID,
    oidcProvider: `${env.VITE_KEYCLOAK_URL}/realms/${env.VITE_KEYCLOAK_REALM}`,
  });
  await kc.init({ onLoad: "login-required", pkceMethod: "S256", checkLoginIframe: false });
  // keycloak-js would jump to the login page on a refused refresh; ECR-002 shows "Session expirée" first
  // only the Playwright expired spec covers this line: the Vitest tests mock keycloak-js
  kc.loginRequired = false;
  // keycloak-js drops the token (and calls this) only when the Keycloak session has ended, not on a network error
  kc.onAuthLogout = () => {
    expired = true;
    listeners.forEach((listener) => listener());
  };
  keycloak = kc;
  expired = false;
  refresh = undefined;
  return kc;
}

/** The access token, renewed when it expires within 30 s; `force` renews it whatever its remaining life. */
export function getToken(force = false): Promise<string> {
  const kc = keycloak;
  if (!kc || expired) return Promise.reject(new Error("session expired"));
  refresh ??= kc
    .updateToken(force ? -1 : 30)
    .then(() => {
      if (!kc.token) throw new Error("no access token after refresh");
      return kc.token;
    })
    .finally(() => {
      refresh = undefined;
    });
  return refresh;
}

export const login = () => keycloak?.login();
export const logout = () => keycloak?.logout();
