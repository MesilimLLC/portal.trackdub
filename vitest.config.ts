import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    alias: { "@": path.resolve(rootDir, "src") },
  },
  test: {
    environment: "node",
    // UI tests (`.test.tsx`) opt into jsdom with a `// @vitest-environment jsdom` docblock.
    include: ["test/**/*.test.{ts,tsx}", "amplify/**/*.test.ts"],
  },
});
