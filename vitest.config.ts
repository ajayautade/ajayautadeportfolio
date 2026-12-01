import path from "node:path";
import { defineConfig } from "vitest/config";

// Unit tests for the pure logic in src/lib (calculators, checkers, share links, llms.txt).
// The UI is checked separately by scripts/mobile-audit.mjs against a production build.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
