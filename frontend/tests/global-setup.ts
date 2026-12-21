import { chromium, type FullConfig } from "@playwright/test";
import { authFile } from "./a11y/session.ts";

/** Signs in once per dev account through the Keycloak form and saves the session that the specs reuse. */
export default async function globalSetup(config: FullConfig) {
  const browser = await chromium.launch();
  // one account after the other: Keycloak refuses a login while another login of the same account is in progress
  for (const account of ["operator", "supervisor", "admin"]) {
    const page = await browser.newPage({ baseURL: config.projects[0].use.baseURL });
    await page.goto("/");
    await page.locator("#username").fill(account);
    await page.locator("#password").fill(`dev-${account}`);
    await page.locator("#kc-login").click();
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.context().storageState({ path: authFile(account) });
    await page.close();
  }
  await browser.close();
}
