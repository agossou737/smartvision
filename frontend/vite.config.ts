import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Same paths as the production Nginx: the browser only ever talks to its own origin.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "./src") } },
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:8001",
      "/ws": { target: "ws://127.0.0.1:8001", ws: true },
      "/stream": { target: "http://127.0.0.1:8889", rewrite: (url) => url.replace(/^\/stream/, "") },
      "/hls": {
        target: "http://127.0.0.1:8888",
        rewrite: (url) => url.replace(/^\/hls/, ""),
        // MediaMTX first redirects to "/<path>/index.m3u8?cookieCheck=1"; keep the redirect under /hls.
        configure: (proxy) => {
          proxy.on("proxyRes", (response) => {
            const location = response.headers.location;
            if (location?.startsWith("/")) response.headers.location = `/hls${location}`;
          });
        },
      },
    },
  },
});
