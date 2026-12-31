import { describe, expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, type Layer, Schedule, Stream } from "effect";
import { TestClock } from "effect/testing";

import { Environment, readAll, run, writeAll } from "#environment/environment.ts";
import { soon } from "../waiting.ts";

const timeout = Duration.minutes(1);

export const leftWithOnly = (name: string, folder = ".") =>
  soon(
    Effect.filterOrFail(
      run("ls -A", { timeout, cwd: folder }),
      ({ stdout }) => stdout === `${name}\n`,
    ),
  );

export const beating = "echo started; while :; do date >> beats; sleep 0.02; done & wait";

const beats = Effect.map(readAll("beats", { maxBytes: 1_000_000 }), (bytes) => bytes.length);

export const beatsOnce = beats.pipe(
  Effect.filterOrFail((size) => size > 0),
  Effect.retry(Schedule.spaced(Duration.millis(10))),
);

export const stillBeating = Effect.gen(function* () {
  yield* Effect.sleep(Duration.millis(100));
  const before = yield* beats;
  yield* Effect.sleep(Duration.millis(200));

  return (yield* beats) > before;
});
const maxBytes = 1_000_000;

export const encode = (text: string) => new TextEncoder().encode(text);
export const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

export const environmentSuite = (name: string, make: Layer.Layer<Environment, unknown>) =>
  describe(name, () => {
    it.live("reads back what it wrote, creating parent directories", () =>
      Effect.gen(function* () {
        const env = yield* Environment;

        yield* env.writeFile("notes/today/plan.txt", Stream.make(encode("Buy "), encode("milk.")));

        const plan = yield* readAll(`${env.cwd}/notes/today/plan.txt`, { maxBytes });

        expect(decode(plan)).toBe("Buy milk.");
      }).pipe(Effect.provide(make)),
    );

    it.live("reads a part of a file, and tells its size", () =>
      Effect.gen(function* () {
        const env = yield* Environment;
        yield* writeAll("plan.txt", encode("Buy milk."));

        const part = env.readFile("plan.txt", { offset: 4, bytesToRead: 4 });

        expect(yield* Stream.mkString(Stream.decodeText(part))).toBe("milk");
        expect(yield* env.sizeOf("plan.txt")).toBe(9);
        expect(yield* Effect.flip(env.sizeOf("missing.txt"))).toMatchObject({ reason: "NotFound" });
      }).pipe(Effect.provide(make)),
    );

    it.live("reports a missing file, and one past its limit", () =>
      Effect.gen(function* () {
        yield* writeAll("plan.txt", encode("Buy milk."));

        expect(yield* Effect.flip(readAll("missing.txt", { maxBytes }))).toMatchObject({
          reason: "NotFound",
          path: "missing.txt",
        });
        expect(yield* Effect.flip(readAll("plan.txt", { maxBytes: 4 }))).toMatchObject({
          reason: "TooLarge",
          path: "plan.txt",
        });
      }).pipe(Effect.provide(make)),
    );

    it.live("leaves a file as it was when new contents fail partway", () =>
      Effect.gen(function* () {
        const env = yield* Environment;

        yield* writeAll("plan.txt", encode("Buy milk."));

        const failed = yield* Effect.flip(
          env.writeFile(
            "plan.txt",
            Stream.concat(Stream.make(encode("Sell")), Stream.fail("lost")),
          ),
        );

        expect(failed).toBe("lost");
        expect(decode(yield* readAll("plan.txt", { maxBytes }))).toBe("Buy milk.");
        yield* leftWithOnly("plan.txt");
      }).pipe(Effect.provide(make)),
    );

    it.live("runs a command in a directory and returns its exit code and output", () =>
      Effect.gen(function* () {
        yield* writeAll("project/name.txt", encode("lumkin"));

        expect(
          yield* run("cat name.txt; echo oops >&2; exit 3", { timeout, cwd: "project" }),
        ).toEqual({
          exitCode: 3,
          stdout: "lumkin",
          stderr: "oops\n",
          truncated: false,
          timedOut: false,
        });
      }).pipe(Effect.provide(make)),
    );

    it.live("gives a command the variables it's passed", () =>
      Effect.gen(function* () {
        const env = { LAST_RUN_AT: "2026-12-28T01:00:00.000Z" };

        expect((yield* run('printf "$LAST_RUN_AT"', { timeout, env })).stdout).toBe(
          env.LAST_RUN_AT,
        );
      }).pipe(Effect.provide(make)),
    );

    it.live("keeps the end of long output", () =>
      Effect.gen(function* () {
        expect(yield* run("printf 0123456789", { timeout, maxOutputBytes: 4 })).toEqual({
          exitCode: 0,
          stdout: "6789",
          stderr: "",
          truncated: true,
          timedOut: false,
        });
      }).pipe(Effect.provide(make)),
    );

    it.live("passes output on while the command runs", () =>
      Effect.gen(function* () {
        const env = yield* Environment;
        const [first] = yield* env
          .exec("echo first; exec sleep 30", { timeout })
          .pipe(Stream.take(1), Stream.runCollect);

        expect(first?.type === "stdout" && decode(first.bytes)).toBe("first\n");
      }).pipe(Effect.provide(make)),
    );

    it.live("stops a command at its timeout, along with what it started", () =>
      Effect.gen(function* () {
        const running = yield* Effect.forkChild(run(beating, { timeout }));

        yield* TestClock.withLive(beatsOnce);
        expect(yield* TestClock.withLive(stillBeating)).toBe(true);
        yield* TestClock.adjust(timeout);

        expect(yield* Fiber.join(running)).toEqual({
          exitCode: undefined,
          stdout: "started\n",
          stderr: "",
          truncated: false,
          timedOut: true,
        });
        expect(yield* TestClock.withLive(stillBeating)).toBe(false);
      }).pipe(Effect.provide([make, TestClock.layer()])),
    );
  });
