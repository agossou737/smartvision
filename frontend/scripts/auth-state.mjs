#!/usr/bin/env node
// Signs in through the local Keycloak form with a dev realm account and saves the session for
// responsive-check.mjs (STORAGE_STATE). Usage: node scripts/auth-state.mjs <baseUrl> <account> <out.json>
import { chromium } from "playwright";

const [baseUrl, account, out] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(baseUrl);
await page.fill("#username", account);
await page.fill("#password", `dev-${account}`);
await page.click("#kc-login");
await page.getByRole("heading", { level: 1 }).waitFor();
await page.context().storageState({ path: out });
await browser.close();
console.log(`signed in as ${account}, session saved to ${out}`);
