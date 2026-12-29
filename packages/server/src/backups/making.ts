import { Clock, Duration, Effect, Layer, Stream } from "effect";

import { Backups } from "./backups.ts";

const every = Duration.toMillis(Duration.minutes(5));
const afterFailing = Duration.toMillis(Duration.minutes(1));

const once = Effect.gen(function* () {
  const { backUp } = yield* Backups;
  const startedAt = yield* Clock.currentTimeMillis;
  const wait = yield* backUp.pipe(
    Effect.as(every),
    Effect.catchCause((cause) =>
      Effect.as(Effect.logWarning("Couldn't back up", cause), afterFailing),
    ),
  );
  const now = yield* Clock.currentTimeMillis;

  yield* Effect.sleep(Duration.millis(Math.max(0, startedAt + wait - now)));
});

export const MakingBackups = Layer.effectDiscard(
  Effect.gen(function* () {
    const { changes, status } = yield* Backups;

    yield* changes.pipe(
      Stream.switchMap(() =>
        Stream.fromEffect(
          Effect.flatMap(status, ({ _tag }) =>
            _tag === "On" ? Effect.forever(once) : Effect.void,
          ),
        ),
      ),
      Stream.runDrain,
      Effect.forkScoped,
    );
  }),
);
