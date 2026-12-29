import { Data, Duration, Effect, Option, RcMap, type Scope } from "effect";

import { Stopped } from "#programs.ts";

export const keptFor = Duration.minutes(5);

export class Asked extends Data.Class<{ readonly id: string; readonly snapshot: string }> {}

export const keeping = Effect.fnUntraced(function* <E>(
  open: (asked: Asked) => Effect.Effect<void, E, Scope.Scope>,
) {
  const kept = yield* RcMap.make({ lookup: open, idleTimeToLive: keptFor });
  const gone = Effect.fail(new Stopped({ message: "That sandbox is gone." }));

  return {
    keep: (asked: Asked) =>
      RcMap.get(kept, asked).pipe(Effect.onError(() => RcMap.invalidate(kept, asked))),
    hold: (asked: Asked) =>
      RcMap.getOption(kept, asked).pipe(
        Effect.catch(() => gone),
        Effect.flatMap(Option.match({ onNone: () => gone, onSome: Effect.succeed })),
      ),
    remove: (asked: Asked) => RcMap.invalidate(kept, asked),
  };
});

export type Keeping<E> = Effect.Success<ReturnType<typeof keeping<E>>>;
