// vite-plus is tooling only (check/test). There is no web preview:
// the native app is bundled by Metro (see metro.config.ts).
import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    include: ["src/*.test.ts"],
  },
});
