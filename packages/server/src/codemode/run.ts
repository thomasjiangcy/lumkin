import * as sea from "node:sea";
import { Worker } from "node:worker_threads";

import { Cause, Data, Effect, Queue } from "effect";

import type { FromWorker, Started, ToWorker } from "./worker.ts";

/** A call the script made failed, and the script hears why. */
export class CallFailed extends Data.TaggedError("CallFailed")<{ readonly message: string }> {}

export class ScriptFailed extends Data.TaggedError("ScriptFailed")<{
  readonly message: string;
  readonly output: ReadonlyArray<string>;
}> {}

export type ScriptFunction = (args: unknown) => Effect.Effect<unknown, CallFailed>;

type Message = FromWorker | { readonly type: "crashed"; readonly message: string };

// The executable carries the worker, bundled on its own, as an asset. From source it's the file.
const start = (started: Started) =>
  sea.isSea()
    ? new Worker(sea.getAsset("codemode-worker.cjs", "utf8"), { eval: true, workerData: started })
    : new Worker(new URL("./worker.ts", import.meta.url), { workerData: started });

/**
 * Runs `code` in a sandbox on a worker thread of its own, so the server goes on while it computes.
 * The script calls `functions` by name, and each runs here. Interrupting it ends the worker.
 */
export const runScript = Effect.fn("codemode.run")(function* (
  code: string,
  functions: Readonly<Record<string, ScriptFunction>>,
) {
  const messages = yield* Queue.unbounded<Message>();
  const worker = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const worker = start({ code, functions: Object.keys(functions) });
      worker.on("message", (message: FromWorker) => Queue.offerUnsafe(messages, message));
      worker.on("error", ({ message }) =>
        Queue.offerUnsafe(messages, { type: "crashed", message }),
      );
      worker.on("exit", () =>
        Queue.offerUnsafe(messages, {
          type: "crashed",
          message: "The script stopped unexpectedly.",
        }),
      );
      return worker;
    }),
    (worker) => Effect.promise(() => worker.terminate()),
  );

  const answer = ({ id, name, args }: Extract<FromWorker, { type: "call" }>) =>
    (
      functions[name]?.(args) ?? Effect.fail(new CallFailed({ message: `There is no ${name}.` }))
    ).pipe(
      Effect.match({
        onSuccess: (value): ToWorker => ({ id, ok: true, value }),
        onFailure: ({ message }): ToWorker => ({ id, ok: false, message }),
      }),
      Effect.catchDefect((defect) =>
        Effect.as(Effect.logError("Script call failed", Cause.die(defect)), {
          id,
          ok: false,
          message: `${name} failed unexpectedly.`,
        } satisfies ToWorker),
      ),
      Effect.flatMap((answer) => Effect.sync(() => worker.postMessage(answer))),
    );

  for (;;) {
    const message = yield* Queue.take(messages);

    switch (message.type) {
      case "call":
        yield* Effect.forkScoped(answer(message));
        break;
      case "done":
        return { output: message.output, value: message.value };
      case "failed":
        return yield* new ScriptFailed({ message: message.message, output: message.output });
      case "crashed":
        return yield* new ScriptFailed({ message: message.message, output: [] });
    }
  }
}, Effect.scoped);
