import { join } from "node:path";

import {
  Clock,
  Context,
  Data,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Scope,
  Semaphore,
} from "effect";

import { dataDirectory } from "#data-directory.ts";
import { type FromProgram, startProgram, type Stopped } from "#programs.ts";
import type { Answer, Ask, Start } from "./program.ts";

export class NookFailed extends Data.TaggedError("NookFailed")<{ readonly message: string }> {}

const most = 4;

type Limits = { readonly idle: Duration.Duration; readonly call: Duration.Duration };

const limits: Limits = { idle: Duration.minutes(1), call: Duration.seconds(10) };

type Running = {
  readonly ask: (ask: Ask) => Effect.Effect<FromProgram<Answer>, Stopped>;
  readonly scope: Scope.Closeable;
  idleSince: number | undefined;
};

type AskNook = (ask: Ask) => Effect.Effect<string, NookFailed>;

const tooSlow = (within: Duration.Duration) =>
  `It took longer than ${Duration.toSeconds(within)}s, so it was stopped.`;
const tooBig = "It used too much memory, so it was stopped.";

const unexpected = ({ message }: Stopped) =>
  Effect.andThen(
    Effect.logError(`A nook's process stopped: ${message}`),
    new NookFailed({ message: "Its data couldn't be read or it stopped unexpectedly." }),
  );

const makeProcesses = ({ idle, call }: Limits) =>
  Effect.gen(function* () {
    const data = yield* dataDirectory;
    const scope = yield* Effect.scope;
    const slots = yield* Semaphore.make(most);
    const locks = new Map<string, Semaphore.Semaphore>();
    const processes = new Map<string, Running>();
    let starting = 0;
    const crowded = () => processes.size + starting > most;

    const lockFor = (id: string) => {
      const lock = locks.get(id) ?? Semaphore.makeUnsafe(1);
      locks.set(id, lock);

      return lock;
    };

    const stop = Effect.fnUntraced(function* (id: string, running: Running) {
      if (processes.get(id) === running) {
        processes.delete(id);
        yield* Scope.close(running.scope, Exit.void);
      }
    });

    const stopLongestIdle = Effect.suspend(() => {
      const [longest] = [...processes]
        .flatMap(([id, running]) =>
          running.idleSince === undefined ? [] : [{ id, running, since: running.idleSince }],
        )
        .sort((one, other) => one.since - other.since);

      return longest === undefined ? Effect.void : stop(longest.id, longest.running);
    });

    const start = Effect.fnUntraced(function* (id: string) {
      if (crowded()) {
        yield* stopLongestIdle;
      }
      yield* slots.take(1);

      const processScope = yield* Scope.make();
      yield* Scope.addFinalizer(processScope, slots.release(1));
      const { ask, stopped } = yield* startProgram<Start, Ask, Answer>("nook", {
        file: join(data, "nooks", id, "data.db"),
      }).pipe(
        Scope.provide(processScope),
        Effect.onError(() => Scope.close(processScope, Exit.void)),
      );
      const running: Running = { ask, scope: processScope, idleSince: undefined };

      processes.set(id, running);
      yield* stopped.pipe(
        Effect.catch(() => stop(id, running)),
        Effect.forkIn(scope),
      );

      return running;
    });

    const rest = Effect.fnUntraced(function* (id: string, running: Running) {
      if (crowded()) {
        return yield* stop(id, running);
      }
      const since = yield* Clock.currentTimeMillis;
      running.idleSince = since;

      yield* Effect.sleep(idle).pipe(
        Effect.andThen(
          Effect.suspend(() => (running.idleSince === since ? stop(id, running) : Effect.void)),
        ),
        Effect.forkIn(scope),
      );
    });

    const asking =
      (id: string, running: Running): AskNook =>
      (ask) =>
        running.ask(ask).pipe(
          Effect.timeoutOrElse({
            duration: call,
            orElse: () => new NookFailed({ message: tooSlow(call) }),
          }),
          Effect.catchTag("Stopped", (stopped) =>
            stopped.signal === "SIGKILL"
              ? new NookFailed({ message: tooBig })
              : unexpected(stopped),
          ),
          Effect.tapError(() => stop(id, running)),
          Effect.flatMap((answer) =>
            answer.type === "returned"
              ? Effect.succeed(answer.json)
              : new NookFailed({ message: "message" in answer ? answer.message : tooBig }),
          ),
        );

    const using = <A, E, R>(id: string, use: (ask: AskNook) => Effect.Effect<A, E, R>) =>
      Effect.gen(function* () {
        const running =
          processes.get(id) ??
          (yield* Effect.acquireUseRelease(
            Effect.sync(() => {
              starting += 1;
            }),
            () => Effect.catchTag(start(id), "Stopped", unexpected),
            () =>
              Effect.sync(() => {
                starting -= 1;
              }),
          ));
        running.idleSince = undefined;

        return yield* use(asking(id, running)).pipe(Effect.ensuring(rest(id, running)));
      }).pipe(
        (work) => lockFor(id).withPermit(work),
        Effect.forkIn(scope),
        Effect.flatMap(Fiber.join),
      );

    yield* Effect.addFinalizer(() =>
      Effect.forEach([...processes], ([id, running]) => stop(id, running), { discard: true }),
    );

    return { using };
  });

export class NookProcesses extends Context.Service<
  NookProcesses,
  Effect.Success<ReturnType<typeof makeProcesses>>
>()("lumkin/NookProcesses") {
  static readonly layerWith = (changed: Partial<Limits>) =>
    Layer.effect(NookProcesses, makeProcesses({ ...limits, ...changed }));

  static readonly layer = Layer.effect(NookProcesses, makeProcesses(limits));
}
