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
    // The embedded-metric log lines are expected output, not noise worth reading.
    onConsoleLog: (log) => (log.includes("\"_aws\"") ? false : undefined),
    include: ["test/**/*.test.{ts,tsx}", "amplify/**/*.test.ts", "src/**/*.test.{ts,tsx}"],
  },
});
