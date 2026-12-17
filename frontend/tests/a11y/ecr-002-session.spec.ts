import { expect, test, type Page } from "@playwright/test";
import { checkState, signIn } from "./session.ts";

const discovery = "**/realms/smart-vision/.well-known/openid-configuration";
const problem = (status: number, title: string) => ({
  status,
  contentType: "application/problem+json",
  body: JSON.stringify({ type: "about:blank", title, status }),
});
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });

test("ECR-002 loading: connecting while keycloak-js starts", async ({ page }) => {
  await page.route(discovery, () => {});
  await page.goto("/cameras");
  await expect(page.getByRole("status")).toContainText("Connexion à Smart Vision...");
  await checkState(page, "ecr-002-connecting");
});

test("ECR-002 error: the login service does not answer", async ({ page }) => {
  await page.route(discovery, (route) => route.abort());
  await page.goto("/cameras");
  await expect(heading(page, "Le service de connexion ne répond pas")).toBeFocused();
  await expect(page.getByRole("alert")).toContainText("prévenez l'équipe d'exploitation");
  await checkState(page, "ecr-002-auth-unreachable");
});

test("ECR-002 error: the API does not answer", async ({ page }) => {
  await page.route("**/api/v1/me", (route) => route.fulfill(problem(503, "Service Unavailable")));
  await page.goto("/cameras");
  await signIn(page, "operator");
  await expect(heading(page, "Smart Vision ne répond pas")).toBeFocused();
  await checkState(page, "ecr-002-api-unreachable");
});

test("ECR-002 error: GET /me answers 403", async ({ page }) => {
  await page.route("**/api/v1/me", (route) => route.fulfill(problem(403, "Forbidden")));
  await page.goto("/cameras");
  await signIn(page, "operator");
  await expect(heading(page, "Accès non autorisé")).toBeFocused();
  await expect(page.getByRole("alert")).toContainText("Le compte operator n'a pas accès à Smart Vision");
  await checkState(page, "ecr-002-forbidden");
});

test("ECR-002 error: the session expired when the silent refresh is refused", async ({ page }) => {
  await page.clock.install();
  await page.route("**/api/v1/me", (route) => route.fulfill(problem(503, "Service Unavailable")));
  await page.goto("/cameras");
  await signIn(page, "operator");
  await expect(heading(page, "Smart Vision ne répond pas")).toBeVisible();
  await page.route("**/protocol/openid-connect/token", (route) =>
    route.fulfill({ status: 400, contentType: "application/json", body: '{"error":"invalid_grant"}' }),
  );
  await page.clock.fastForward("05:00");
  await page.getByRole("button", { name: "Réessayer" }).click();
  await expect(heading(page, "Votre session a expiré")).toBeFocused();
  await expect(page.getByRole("button", { name: "Se reconnecter" })).toBeVisible();
  await checkState(page, "ecr-002-expired");
});
