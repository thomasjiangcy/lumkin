import { Clock, Duration, Effect, Schedule } from "effect";

const betweenLooks = Duration.hours(1);
const mostAge = Duration.days(7);
const betweenRebuilds = Duration.days(1);
const backoff = Schedule.min([
  Schedule.exponential(Duration.minutes(1), 2),
  Schedule.spaced(betweenLooks),
]).pipe(Schedule.jittered);

export const keepFresh = <E, R>({
  what,
  setUp,
  builtAt,
  hasRoom,
  build,
  changed = Effect.never,
}: {
  readonly what: string;
  readonly setUp: Effect.Effect<boolean, never, R>;
  readonly builtAt: Effect.Effect<number, never, R>;
  readonly hasRoom: Effect.Effect<boolean, never, R>;
  readonly build: Effect.Effect<void, E, R>;
  readonly changed?: Effect.Effect<void>;
}) => {
  let triedAt = -Infinity;

  const isOld = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;

    return (
      now - (yield* builtAt) > Duration.toMillis(mostAge) &&
      now - triedAt > Duration.toMillis(betweenRebuilds)
    );
  });

  const rebuildWhenOld = Effect.gen(function* () {
    if (!(yield* isOld) || !(yield* hasRoom)) {
      return;
    }
    triedAt = yield* Clock.currentTimeMillis;
    yield* Effect.logInfo(`Building ${what} again`);
    yield* build;
    yield* Effect.logInfo(`Built ${what} again`);
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning(`Couldn't build ${what} again. Keeping the one from before.`, cause),
    ),
  );

  const triedOnlyBefore = Effect.sync(() => {
    triedAt = -Infinity;
  });
  const untilNextLook = Effect.raceFirst(
    Effect.sleep(betweenLooks),
    Effect.andThen(changed, triedOnlyBefore),
  );

  return Effect.repeat(setUp, { schedule: backoff, until: (ready) => ready }).pipe(
    Effect.andThen(rebuildWhenOld),
    Effect.andThen(untilNextLook),
    Effect.forever,
  );
};
