import { createReadStream, existsSync } from "node:fs";
import { basename } from "node:path";

import { DevToolsVite } from "@effect/ui-devtools/node";
import { defineConfig, type Plugin } from "vite";

const workbenchFiles = new URL("src/workbench/files/", import.meta.url);

const files: Plugin = {
  name: "workbench-files",
  apply: "serve",
  configureServer: (server) => {
    server.middlewares.use("/files/", (request, response, next) => {
      const file = new URL(basename(request.url?.split("?")[0] ?? ""), workbenchFiles);

      if (!existsSync(file)) {
        return next();
      }
      response.setHeader("content-type", "image/jpeg");
      createReadStream(file).pipe(response);
    });
  },
};

export default defineConfig({
  plugins: [
    DevToolsVite.plugin({
      workbench: { cases: "/src/**/*.cases.ts", setup: "/src/workbench/styles.css" },
    }),
    files,
  ],
});
