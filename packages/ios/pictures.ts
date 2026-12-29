import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, FileSystem } from "effect";

import { simulatorNamed, workbench, workbenchOn, xcrun } from "./simulator.ts";

const looks = ["light", "dark", "large-text", "duo-closed", "duo-open", "ipad", "ipad-wide"];

const page = (states: ReadonlyArray<string>) => `<!doctype html>
<meta charset="utf-8">
<title>Lumkin on iPhone and iPad</title>
<style>
  body { margin: 2rem; background: #8a939e; font: 1rem system-ui; }
  section { display: flex; align-items: start; gap: 1.5rem; margin-bottom: 3rem; }
  img { zoom: 0.5; border-radius: 3rem; }
</style>
${states
  .map(
    (state) => `<h2>${state}</h2>
<section>${looks.map((look) => `<img src="${state}/${look}.png" alt="${state}, ${look}">`).join("")}</section>`,
  )
  .join("\n")}
`;

const pictures = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const device = yield* simulatorNamed("Lumkin tests");
  const [, , only = ""] = process.argv;
  const shown = `${import.meta.dirname}/dist/pictures`;

  yield* workbenchOn(device);
  const app = (yield* xcrun(["simctl", "get_app_container", device, workbench, "data"])).trim();
  yield* fs.remove(`${app}/Documents`, { recursive: true, force: true });
  yield* xcrun([
    "simctl",
    "launch",
    "--console",
    device,
    workbench,
    "-pictures",
    "YES",
    "-only",
    only,
  ]);

  yield* fs.remove(shown, { recursive: true, force: true });
  yield* fs.copy(`${app}/Documents`, shown);
  const states = (yield* fs.readDirectory(shown, { recursive: true }))
    .filter((path) => path.endsWith("/light.png"))
    .map((path) => path.replace("/light.png", ""))
    .toSorted();
  yield* fs.writeFileString(`${shown}/index.html`, page(states));
  yield* Effect.sync(() => process.stdout.write(`${states.length} states: ${shown}/index.html\n`));
});

NodeRuntime.runMain(pictures.pipe(Effect.provide(NodeServices.layer)));
