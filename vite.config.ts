import { defineConfig, type Plugin } from "vite";
// @ts-expect-error modul JS backend lokal tanpa tipe
import { apiMiddleware } from "./server/youtube-backend.mjs";

// Satu perintah `npm run dev` menjalankan frontend + backend YouTube lokal.
function youtubeBackend(): Plugin {
  return {
    name: "kebut-hero-youtube-backend",
    configureServer(server) {
      server.middlewares.use(apiMiddleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use(apiMiddleware());
    },
  };
}

export default defineConfig({
  plugins: [youtubeBackend()],
  build: { minify: "esbuild", cssMinify: "esbuild", sourcemap: false },
});
