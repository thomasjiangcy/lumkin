import { DevToolsVite } from "@effect/ui-devtools/node";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    // `pnpm workbench` shows each case in a *.cases.ts file at /__workbench/, and pages parked in src/workbench, which never ship.
    DevToolsVite.plugin({
      workbench: { cases: "/src/**/*.cases.ts", setup: "/src/workbench/styles.css" },
    }),
  ],
});
