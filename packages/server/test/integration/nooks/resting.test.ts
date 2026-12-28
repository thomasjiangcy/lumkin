import { spawnSync } from "node:child_process";

import { describe, expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, Layer, Schedule } from "effect";

import { NookProcesses } from "#nooks/processes.ts";
import { eventually } from "../home.ts";
import { asking, fiveNooks } from "./misbehaving.ts";

const children = Effect.sync(() =>
  spawnSync("pgrep", ["-P", String(process.pid), "-f", "main.ts nook"], { encoding: "utf8" })
    .stdout.split("\n")
    .filter(Boolean),
);

describe("nook processes", { concurrent: false }, () => {
  it.live("serves more nooks than it keeps processes for", () =>
    Effect.gen(function* () {
      const ask = yield* asking;
      const ids = ["one", "two", "three", "four", "five"];
      const counts: Array<number> = [];
      const counting = yield* children.pipe(
        Effect.tap((pids) => Effect.sync(() => counts.push(pids.length))),
        Effect.repeat(Schedule.spaced(20)),
        Effect.forkChild,
      );

      for (const round of [1, 2]) {
        yield* Effect.forEach(ids, (id) => ask("add", { title: `${id} ${round}` }, id), {
          concurrency: "unbounded",
        });
      }
      yield* Fiber.interrupt(counting);
      expect(Math.max(...counts)).toBeLessThanOrEqual(4);
      for (const id of ids) {
        expect(yield* ask("items", {}, id)).toHaveLength(2);
      }
    }).pipe(Effect.provide(NookProcesses.layer.pipe(Layer.provideMerge(fiveNooks)))),
  );

  it.live("ends its process when nobody calls, and starts again", () =>
    Effect.gen(function* () {
      const ask = yield* asking;

      yield* ask("add", { title: "Milk" });
      yield* eventually(Effect.filterOrFail(children, (pids) => pids.length === 0));
      expect(yield* ask("items")).toHaveLength(1);
    }).pipe(
      Effect.provide(
        NookProcesses.layerWith({ idle: Duration.millis(50) }).pipe(Layer.provideMerge(fiveNooks)),
      ),
    ),
  );
});
