/// <reference types="vitest/config" />
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

const requiredEnv = ["VITE_API_URL", "VITE_KEYCLOAK_URL", "VITE_KEYCLOAK_REALM", "VITE_KEYCLOAK_CLIENT_ID", "VITE_MEDIAMTX_URL"];

export default defineConfig(({ command, mode }) => {
  // a build reads no .env.development: without its values the bundle would call `undefined/api/v1`
  const missing = requiredEnv.filter((name) => !loadEnv(mode, import.meta.dirname, "VITE_")[name]);
  if (command === "build" && missing.length > 0) throw new Error(`vite build: missing ${missing.join(", ")} in the environment`);
  return {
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
  };
});
