/// <reference types="vitest/config" />
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "./src") } },
  server: { port: 5181, strictPort: true },
  test: {
    // the public dev values live in .env.development, which Vite reads only when serving
    env: loadEnv("development", import.meta.dirname, "VITE_"),
    environment: "jsdom",
    setupFiles: ["src/test-setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    // node:test suite copied from the ui skill, run by `node --test` in the test script
    exclude: ["src/lib/inputs.test.ts"],
  },
});
