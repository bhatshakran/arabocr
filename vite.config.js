import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  base: "./",
  // Only explicitly public configuration may be bundled.
  envPrefix: ["VITE_API_BASE_URL", "VITE_MUTALAAH_PUBLIC_WEB", "VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY", "VITE_MUTALAAH_ALLOW_SIGNUP", "VITE_MUTALAAH_BOOK_ASSET_BASE_URL"],
  root: resolve(process.cwd(), "web"),
  publicDir: resolve(process.cwd(), "web/public"),
  build: {
    outDir: resolve(process.cwd(), "dist"),
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
  },
  server: {
    port: 8765,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:9000",
        changeOrigin: true,
      },
    },
  },
});
