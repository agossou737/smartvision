import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  use: { baseURL: "http://localhost:5174" },
  webServer: { command: "pnpm dev", url: "http://localhost:5174", reuseExistingServer: false },
});
