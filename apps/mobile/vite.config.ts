// Vite (vite-plus) serves the web preview and runs check/test tooling.
// It does NOT bundle the native app: Expo native targets use Metro
// (see metro.config.js and README.md).
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

export default defineConfig({
  plugins: [react()],
  root: "src/web",
  build: {
    outDir: "../../dist-web",
    emptyOutDir: true,
  },
  test: {
    // root is src/web; unit tests live in src/
    include: ["../*.test.ts"],
  },
});
