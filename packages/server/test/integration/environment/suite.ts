import { describe, expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, type Layer, Schedule, Stream } from "effect";
import { TestClock } from "effect/testing";

import { Environment, readAll, run, writeAll } from "#environment/environment.ts";

const timeout = Duration.minutes(1);
const maxBytes = 1_000_000;

export const encode = (text: string) => new TextEncoder().encode(text);
export const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** What every environment must do. Each test gets a new environment from `make`. */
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
        expect((yield* run("ls -A", { timeout })).stdout).toBe("plan.txt\n");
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
        // Taking the first output stops the command. Starting no process after it means none can
        // miss the stop and be left to be killed 2 s later.
        const [first] = yield* env
          .exec("echo first; exec sleep 30", { timeout })
          .pipe(Stream.take(1), Stream.runCollect);

        expect(first?.type === "stdout" && decode(first.bytes)).toBe("first\n");
      }).pipe(Effect.provide(make)),
    );

    it.live("stops a command at its timeout, along with what it started", () =>
      Effect.gen(function* () {
        const running = yield* Effect.forkChild(
          run("echo started; sleep 30 & echo $! > child; wait", { timeout }),
        );

        // Once the command has written its child's id, it has started, and so has its timer.
        yield* TestClock.withLive(
          readAll("child", { maxBytes: 100 }).pipe(
            Effect.filterOrFail((pid) => decode(pid).endsWith("\n")),
            Effect.retry(Schedule.spaced(Duration.millis(10))),
          ),
        );
        yield* TestClock.adjust(timeout);

        expect(yield* Fiber.join(running)).toEqual({
          exitCode: undefined,
          stdout: "started\n",
          stderr: "",
          truncated: false,
          timedOut: true,
        });
        expect((yield* run("kill -0 $(cat child)", { timeout })).exitCode).not.toBe(0);
      }).pipe(Effect.provide([make, TestClock.layer()])),
    );
  });
