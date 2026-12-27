import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { defineConfig } from "vite";

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        // Server-only modules must never enter the browser bundle. They are
        // reached from browser-shared code only via guarded dynamic imports
        // (runTool -> toolRegistry, resilience -> outboundTransport) that
        // return early in the browser (`typeof window` checks), but Rollup
        // still bundles them — and hard-fails on their named Node-builtin
        // imports ("Readable" is not exported by "__vite-browser-external").
        // Externalising prunes the whole server cluster from the client
        // graph; the esbuild server bundle (dist/server.cjs) still inlines
        // them, and the guarded dynamic imports never execute in a browser.
        external: [
          /(^|[\\/])toolRegistry(\.[a-z]+)?$/,
          /(^|[\\/])(outboundTransport|safeFetch|sandboxRunner)(\.[a-z]+)?$/,
          /core[\\/]search[\\/]/
        ]
      }
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, ".")
      }
    },
    server: {
      // Preview/proxy hosts used by hosted sandboxes. Requests with a Host
      // header outside this list are rejected by Vite (403), which breaks the
      // proxied preview; add deployment-specific hosts via ALO_DEV_ALLOWED_HOSTS
      // (comma separated) instead of editing this file.
      allowedHosts: [".e2b.app", ...(process.env.ALO_DEV_ALLOWED_HOSTS || "").split(",").filter(Boolean)],
      // HMR can be switched off with DISABLE_HMR=true. File watching is then
      // disabled as well, which reduces CPU use in constrained containers.
      hmr: process.env.DISABLE_HMR !== "true",
      watch: process.env.DISABLE_HMR === "true" ? null : {}
    }
  };
});
