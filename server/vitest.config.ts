import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // One PostgreSQL test database shared by all files: run files
    // sequentially so table truncation between tests stays isolated.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    include: ["test/**/*.test.ts"],
  },
});
