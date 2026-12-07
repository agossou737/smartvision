import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Development stack only: local Keycloak, API and Compose PostgreSQL, dev seed accounts.
export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const KEYCLOAK = "http://127.0.0.1:8180";
const API = "http://127.0.0.1:8001/api/v1";

export function seedPassword(username: string): string {
  const realm = JSON.parse(readFileSync(`${ROOT}infra/keycloak/smart-vision-realm.json`, "utf8"));
  return realm.users.find((candidate: { username: string }) => candidate.username === username).credentials[0].value;
}

function envValue(name: string): string {
  const line = readFileSync(`${ROOT}.env`, "utf8").split("\n").find((entry) => entry.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} missing from .env`);
  return line.slice(name.length + 1).trim();
}

async function passwordGrant(realm: string, clientId: string, username: string, password: string): Promise<string> {
  const response = await fetch(`${KEYCLOAK}/realms/${realm}/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "password", client_id: clientId, username, password }),
  });
  if (!response.ok) throw new Error(`token request for ${username} failed: ${response.status}`);
  return (await response.json()).access_token;
}

// The smart-vision-dev-cli client (direct grants, development only) gives the journeys an API token.
export const tokenFor = (username: string) => passwordGrant("smart-vision", "smart-vision-dev-cli", username, seedPassword(username));

export async function api<T = unknown>(username: string, method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${await tokenFor(username)}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(`${method} ${path} as ${username} failed: ${response.status}`);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

// For rows no API creates yet (alerts arrive with the engine in phase 10).
export function sql(query: string): string {
  return execFileSync("docker", ["compose", "-f", `${ROOT}docker-compose.yml`, "exec", "-T", "postgres", "psql", "-U", "smart_vision", "-d", "smart_vision", "-At", "-c", query], { encoding: "utf8" }).trim();
}

// Review Focus 1: a 60 s access token forces refreshes during the journeys. null restores the realm default.
// Uses the Keycloak admin REST API (what kcadm.sh calls) so the admin password never appears on a command line.
export async function setFrontendTokenLifespan(seconds: number | null): Promise<void> {
  const admin = await passwordGrant("master", "admin-cli", "admin", envValue("KEYCLOAK_ADMIN_PASSWORD"));
  const headers = { Authorization: `Bearer ${admin}`, "Content-Type": "application/json" };
  const base = `${KEYCLOAK}/admin/realms/smart-vision/clients`;
  const [client] = await (await fetch(`${base}?clientId=smart-vision-frontend`, { headers })).json();
  const attributes = { ...client.attributes, "access.token.lifespan": seconds === null ? "" : String(seconds) };
  const response = await fetch(`${base}/${client.id}`, { method: "PUT", headers, body: JSON.stringify({ ...client, attributes }) });
  if (!response.ok) throw new Error(`client update failed: ${response.status}`);
}

export type Camera = { id: number; code: string; name: string };
