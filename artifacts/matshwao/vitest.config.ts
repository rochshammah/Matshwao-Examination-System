import { defineConfig } from "vitest/config";

// Unit tests for framework-free logic (marks autosave, input parsing). Kept
// separate from vite.config.ts, which needs dev-server environment variables.
export default defineConfig({
  test: { include: ["src/**/*.test.ts"], environment: "node" },
});
