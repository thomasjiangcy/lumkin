import { type ChildProcess, spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { setPriority } from "node:os";
import * as sea from "node:sea";
import { fileURLToPath } from "node:url";

import { Cause, Data, Deferred, Effect, Queue } from "effect";

type Ready = { readonly type: "ready" };
type Failed = {
  readonly type: "failed";
  readonly message: string;
  readonly signal?: NodeJS.Signals;
};
type Message = { readonly type: string };

export type FromProgram<Answer extends Message> = Ready | Failed | Answer;

export class Stopped extends Data.TaggedError("Stopped")<{
  readonly message: string;
  readonly signal?: NodeJS.Signals;
}> {}

const main = sea.isSea() ? [] : [fileURLToPath(new URL("./cli/main.ts", import.meta.url))];

const isFailed = (message: Message): message is Failed => message.type === "failed";

export const startProgram = Effect.fn("programs.start")(function* <
  Start extends object,
  Ask extends object,
  Answer extends Message,
>(command: string, first: Start) {
  const answers = yield* Queue.unbounded<FromProgram<Answer>>();
  const stopped = yield* Deferred.make<never, Stopped>();
  const child = yield* Effect.acquireRelease(
    Effect.sync((): ChildProcess => {
      const end = (message: string, signal?: NodeJS.Signals | null) => {
        const failed = { message, ...(signal ? { signal } : {}) };

        Queue.offerUnsafe(answers, { type: "failed", ...failed });
        Deferred.doneUnsafe(stopped, Effect.fail(new Stopped(failed)));
      };
      const child = spawn(process.execPath, [...main, command], {
        env: {},
        serialization: "advanced",
        stdio: ["ignore", "ignore", "inherit", "ipc"],
      });
      child.on("message", (message: FromProgram<Answer>) =>
        isFailed(message) ? end(message.message) : Queue.offerUnsafe(answers, message),
      );
      child.on("error", ({ message }) => end(message));
      child.on("exit", (code, signal) => end(`It stopped with ${signal ?? code}`, signal));

      return child;
    }),
    (child) =>
      Effect.callback<void>((resume) => {
        if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
          resume(Effect.void);
        } else {
          child.once("exit", () => resume(Effect.void));
          child.kill("SIGKILL");
        }
      }),
  );
  const send = Effect.fnUntraced(function* (message: Start | Ask) {
    yield* Effect.callback<void, Stopped>((resume) => {
      child.send(message, (error) =>
        resume(error === null ? Effect.void : Effect.fail(new Stopped({ message: error.message }))),
      );
    });
    const answer = yield* Queue.take(answers);

    return isFailed(answer) ? yield* new Stopped(answer) : answer;
  });

  yield* send(first);

  return { ask: (message: Ask) => send(message), stopped: Deferred.await(stopped) };
});

const giveWay = Effect.promise(async () => {
  setPriority(10);

  if (process.platform === "linux") {
    await writeFile("/proc/self/oom_score_adj", "1000");
  }
});

export const answerParent = <Start, Ask, Answer extends Message>(
  load: (start: Start) => Promise<(ask: Ask) => Effect.Effect<Answer>>,
) => {
  const say = (message: FromProgram<Answer>) => Effect.sync(() => process.send?.(message));

  return Effect.gen(function* () {
    const started = Effect.callback<Start>((resume) => {
      process.once("message", (start: Start) => resume(Effect.succeed(start)));
    });
    const asked = yield* Queue.unbounded<Ask>();

    process.on("disconnect", () => process.kill(process.pid, "SIGKILL"));
    const start = yield* started;
    yield* giveWay;

    const answer = yield* Effect.promise(() => load(start));

    process.on("message", (ask: Ask) => Queue.offerUnsafe(asked, ask));
    yield* say({ type: "ready" });

    return yield* Queue.take(asked).pipe(
      Effect.flatMap(answer),
      Effect.flatMap(say),
      Effect.forever,
    );
  }).pipe(Effect.catchCause((cause) => say({ type: "failed", message: Cause.pretty(cause) })));
};
