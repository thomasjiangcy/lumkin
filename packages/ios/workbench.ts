import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Console, Effect, FileSystem, Stream } from "effect";

import { startedSimulator, workbench, workbenchOn, xcrun } from "./simulator.ts";

const show = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const [, , model] = process.argv;
  const device = yield* model === undefined
    ? startedSimulator("Lumkin workbench")
    : startedSimulator(`Lumkin workbench, ${model}`, model);
  const launched = workbenchOn(device).pipe(
    Effect.andThen(xcrun(["simctl", "launch", "--terminate-running-process", device, workbench])),
    Effect.catchTag("CommandFailed", ({ message }) => Console.error(message)),
  );
  const changes = ["Lumkin", "Shared", "Samples", "Workbench"].map((folder) =>
    fs.watch(`${import.meta.dirname}/${folder}`, { recursive: true }),
  );

  yield* xcrun(["open", "-g", "-a", "DeviceHub"]);
  yield* Stream.mergeAll(changes, { concurrency: "unbounded" }).pipe(
    Stream.debounce("200 millis"),
    Stream.map(() => launched),
    (changed) => Stream.concat(Stream.make(launched), changed),
    Stream.switchMap(Stream.fromEffect),
    Stream.runDrain,
  );
});

NodeRuntime.runMain(show.pipe(Effect.scoped, Effect.provide(NodeServices.layer)));
