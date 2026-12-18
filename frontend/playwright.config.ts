import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  globalSetup: "./tests/global-setup.ts",
  // the fixtures also take tokens with the password grant: Keycloak refuses concurrent logins of one account
  workers: 1,
  use: { baseURL: "http://localhost:5181" },
  webServer: { command: "pnpm dev", url: "http://localhost:5181", reuseExistingServer: false },
});
