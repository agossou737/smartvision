import Keycloak from "keycloak-js";

// Public client values (PKCE, no secret).
export const keycloak = new Keycloak({ url: "http://127.0.0.1:8180", realm: "smart-vision", clientId: "smart-vision-frontend" });

export const initOptions = { onLoad: "login-required", pkceMethod: "S256", checkLoginIframe: false } as const;
