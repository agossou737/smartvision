import { chromium, type FullConfig } from "@playwright/test";
import { seedPassword, setFrontendTokenLifespan } from "./e2e/helpers";

// Dev realm seed users (infra/keycloak/smart-vision-realm.json); their passwords are dev fixtures, read from the seed.
const ROLES = { operator: "operator", admin: "admin", "super-admin": "super-admin" } as const;

export const statePath = (role: keyof typeof ROLES) => `playwright/.auth/${role}.json`;

export default async function globalSetup(config: FullConfig) {
  await setFrontendTokenLifespan(60);
  const baseURL = config.projects[0].use.baseURL!;
  const browser = await chromium.launch();
  for (const [role, username] of Object.entries(ROLES)) {
    const page = await browser.newPage();
    await page.goto(baseURL);
    await page.getByLabel("Username or email").fill(username);
    await page.getByLabel("Password", { exact: true }).fill(seedPassword(username));
    await page.getByRole("button", { name: "Sign In" }).click();
    await page.getByRole("navigation", { name: "Navigation principale" }).waitFor();
    await page.context().storageState({ path: statePath(role as keyof typeof ROLES) });
    await page.close();
  }
  await browser.close();
}
