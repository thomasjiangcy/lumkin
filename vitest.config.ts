import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["./scripts/vitest/build-pages.ts"],
    // A worker runs one file after another and imports shared modules once, instead of once per
    // file. Safe while nothing keeps state at module level: Sentry's client, the one process-wide
    // thing, is cleared when its layer closes.
    isolate: false,
    sequence: { concurrent: true },
  },
});
