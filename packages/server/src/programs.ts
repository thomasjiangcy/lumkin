import { type ChildProcess, spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { constants, setPriority } from "node:os";
import * as sea from "node:sea";
import { fileURLToPath } from "node:url";

import { Cause, Deferred, Effect, Queue, Schema } from "effect";

type Ready = { readonly type: "ready" };
type Failed = { readonly type: "failed"; readonly message: string };
type Message = { readonly type: string };

export type FromProgram<Answer extends Message> = Ready | Failed | Answer;

export class Stopped extends Schema.TaggedError<Stopped>()("Stopped", {
  message: Schema.String,
  signal: Schema.optionalKey(Schema.String),
}) {}

const main = sea.isSea() ? [] : [fileURLToPath(new URL("./cli/main.ts", import.meta.url))];

export type Command = readonly [string, ...ReadonlyArray<string>];

export const lumkin = (command: string): Command => [process.execPath, ...main, command];

const isFailed = (message: Message): message is Failed => message.type === "failed";

const killedInShell = 128 + constants.signals.SIGKILL;

export const runProgram = Effect.fnUntraced(function* <Child extends ChildProcess>(
  start: () => Child,
) {
  const stopped = yield* Deferred.make<never, Stopped>();
  const child = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const child = start();
      const end = (why: Stopped) => Deferred.doneUnsafe(stopped, Effect.fail(why));

      child.on("error", ({ message }) => end(new Stopped({ message })));
      child.on("exit", (code, signal) => {
        const by = signal ?? (code === killedInShell ? "SIGKILL" : undefined);

        end(
          new Stopped({
            message: `It stopped with ${signal ?? code}`,
            ...(by === undefined ? {} : { signal: by }),
          }),
        );
      });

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

  return { child, stopped };
});

export const startProgram = Effect.fn("programs.start")(function* <
  Start extends object,
  Ask extends object,
  Answer extends Message,
>(command: string, first: Start) {
  const answers = yield* Queue.unbounded<Ready | Answer>();
  const { child, stopped } = yield* runProgram(() => {
    const [file, ...args] = lumkin(command);

    return spawn(file, args, {
      env: {},
      serialization: "advanced",
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
  });

  child.on("message", (message: FromProgram<Answer>) =>
    isFailed(message)
      ? Deferred.doneUnsafe(stopped, Effect.fail(new Stopped({ message: message.message })))
      : Queue.offerUnsafe(answers, message),
  );
  const send = Effect.fnUntraced(function* (message: Start | Ask) {
    yield* Effect.callback<void, Stopped>((resume) => {
      child.send(message, (error) =>
        resume(error === null ? Effect.void : Effect.fail(new Stopped({ message: error.message }))),
      );
    });

    return yield* Effect.raceFirst(Queue.take(answers), Deferred.await(stopped));
  });

  yield* send(first);

  return { ask: (message: Ask) => send(message), stopped: Deferred.await(stopped) };
});

export const giveWay = Effect.promise(async () => {
  setPriority(10);

  if (process.platform === "linux") {
    await writeFile("/proc/self/oom_score_adj", "1000");
  }
});

export const answerParent = <Start, Ask, Answer extends Message>(
  load: (start: Start) => Promise<(ask: Ask) => Effect.Effect<Answer>>,
) => {
  const stop = () => process.kill(process.pid, "SIGKILL");
  const say = (message: FromProgram<Answer>) =>
    Effect.sync(() =>
      process.send?.(message, undefined, undefined, (error) => {
        if (error !== null) {
          stop();
        }
      }),
    );

  return Effect.gen(function* () {
    const started = Effect.callback<Start>((resume) => {
      process.once("message", (start: Start) => resume(Effect.succeed(start)));
    });
    const asked = yield* Queue.unbounded<Ask>();

    process.on("disconnect", stop);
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
