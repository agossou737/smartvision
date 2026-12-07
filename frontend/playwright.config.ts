import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  globalSetup: "./tests/global-setup.ts",
  globalTeardown: "./tests/global-teardown.ts",
  use: { baseURL: "http://localhost:5174", storageState: "playwright/.auth/admin.json" },
  webServer: { command: "pnpm dev", url: "http://localhost:5174", reuseExistingServer: false },
});
