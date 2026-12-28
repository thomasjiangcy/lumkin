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

import { type FromProgram, startProgram, type Stopped } from "#programs.ts";
import type { Answer, Ask, Start } from "./program.ts";

export class NookFailed extends Data.TaggedError("NookFailed")<{
  readonly message: string;
  readonly field?: string | undefined;
}> {}

const most = 4;

type Limits = { readonly idle: Duration.Duration; readonly call: Duration.Duration };

const longestUpkeep = Duration.minutes(1);

const limits: Limits = { idle: Duration.minutes(1), call: Duration.seconds(10) };

type Running = {
  readonly ask: (ask: Ask) => Effect.Effect<FromProgram<Answer>, Stopped>;
  readonly scope: Scope.Closeable;
  idleSince: number | undefined;
};

export type AskNook = (ask: Ask) => Effect.Effect<string, NookFailed>;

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
    const scope = yield* Effect.scope;
    const slots = yield* Semaphore.make(most);
    const locks = new Map<string, Semaphore.Semaphore>();
    const processes = new Map<string, Running>();
    let starting = 0;
    const crowded = () => processes.size + starting > most;

    const lockFor = (file: string) => {
      const lock = locks.get(file) ?? Semaphore.makeUnsafe(1);
      locks.set(file, lock);

      return lock;
    };

    const stop = Effect.fnUntraced(function* (file: string, running: Running) {
      if (processes.get(file) === running) {
        processes.delete(file);
        yield* Scope.close(running.scope, Exit.void);
      }
    });

    const stopLongestIdle = Effect.suspend(() => {
      const [longest] = [...processes]
        .flatMap(([file, running]) =>
          running.idleSince === undefined ? [] : [{ file, running, since: running.idleSince }],
        )
        .sort((one, other) => one.since - other.since);

      return longest === undefined ? Effect.void : stop(longest.file, longest.running);
    });

    const start = Effect.fnUntraced(function* (file: string) {
      if (crowded()) {
        yield* stopLongestIdle;
      }
      yield* slots.take(1);

      const processScope = yield* Scope.make();
      yield* Scope.addFinalizer(processScope, slots.release(1));
      const { ask, stopped } = yield* startProgram<Start, Ask, Answer>("nook", {
        file,
      }).pipe(
        Scope.provide(processScope),
        Effect.onError(() => Scope.close(processScope, Exit.void)),
      );
      const running: Running = { ask, scope: processScope, idleSince: undefined };

      processes.set(file, running);
      yield* stopped.pipe(
        Effect.catch(() => stop(file, running)),
        Effect.forkIn(scope),
      );

      return running;
    });

    const rest = Effect.fnUntraced(function* (file: string, running: Running) {
      if (crowded()) {
        return yield* stop(file, running);
      }
      const since = yield* Clock.currentTimeMillis;
      running.idleSince = since;

      yield* Effect.sleep(idle).pipe(
        Effect.andThen(
          Effect.suspend(() => (running.idleSince === since ? stop(file, running) : Effect.void)),
        ),
        Effect.forkIn(scope),
      );
    });

    const asking =
      (file: string, running: Running): AskNook =>
      (ask) => {
        const longest = ask.type === "call" ? call : longestUpkeep;

        return running.ask(ask).pipe(
          Effect.timeoutOrElse({
            duration: longest,
            orElse: () => new NookFailed({ message: tooSlow(longest) }),
          }),
          Effect.catchTag("Stopped", (stopped) =>
            stopped.signal === "SIGKILL"
              ? new NookFailed({ message: tooBig })
              : unexpected(stopped),
          ),
          Effect.tapError(() => stop(file, running)),
          Effect.flatMap((answer) =>
            answer.type === "returned"
              ? Effect.succeed(answer.json)
              : new NookFailed("message" in answer ? answer : { message: tooBig }),
          ),
        );
      };

    const using = <A, E, R>(file: string, use: (ask: AskNook) => Effect.Effect<A, E, R>) =>
      Effect.gen(function* () {
        const running =
          processes.get(file) ??
          (yield* Effect.acquireUseRelease(
            Effect.sync(() => {
              starting += 1;
            }),
            () => Effect.catchTag(start(file), "Stopped", unexpected),
            () =>
              Effect.sync(() => {
                starting -= 1;
              }),
          ));
        running.idleSince = undefined;

        return yield* use(asking(file, running)).pipe(Effect.ensuring(rest(file, running)));
      }).pipe(
        (work) => lockFor(file).withPermit(work),
        Effect.forkIn(scope),
        Effect.flatMap(Fiber.join),
      );

    yield* Effect.addFinalizer(() =>
      Effect.forEach([...processes], ([file, running]) => stop(file, running), { discard: true }),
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
