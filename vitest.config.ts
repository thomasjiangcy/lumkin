import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["./scripts/vitest/build-pages.ts"],
    isolate: false,
    maxWorkers: "50%",
    sequence: { concurrent: true },
    testTimeout: 60_000,
    expect: { poll: { timeout: 15_000 } },
  },
});
