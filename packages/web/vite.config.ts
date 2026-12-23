import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";

import { DevToolsVite } from "@effect/ui-devtools/node";
import { defineConfig, type Plugin } from "vite";

const workbenchFiles = new URL("src/workbench/files/", import.meta.url);

const videos = new Set(["walk", "steps"]);

const files: Plugin = {
  name: "workbench-files",
  apply: "serve",
  configureServer: (server) => {
    server.middlewares.use("/files/", (request, response, next) => {
      const name = basename(request.url?.split("?")[0] ?? "");
      const file = new URL(name, workbenchFiles);

      if (!existsSync(file)) {
        return next();
      }
      response.setHeader("content-type", videos.has(name) ? "video/mp4" : "image/jpeg");
      response.setHeader("accept-ranges", "bytes");
      const contents = readFileSync(file);
      const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "") ?? [];

      if (from === undefined) {
        return response.end(contents);
      }
      const last = to ? Number(to) : contents.length - 1;
      response.statusCode = 206;
      response.setHeader("content-range", `bytes ${from}-${last}/${contents.length}`);
      response.end(contents.subarray(Number(from), last + 1));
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
