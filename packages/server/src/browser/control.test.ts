import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber } from "effect";

import { control } from "./control.ts";

it.live("answers for Lumkin at once, but lets the step it's on finish first", () =>
  Effect.gen(function* () {
    const { handBack, isTaken, takeOver, unlessTaken, wasTaken } = yield* control;
    const did: Array<string> = [];
    const doing = (what: string) => Effect.sync(() => did.push(what));
    const started = yield* Deferred.make<void>();
    const finish = yield* Deferred.make<void>();
    const step = Effect.uninterruptible(
      Deferred.succeed(started, undefined).pipe(
        Effect.andThen(Deferred.await(finish)),
        Effect.andThen(doing("step")),
      ),
    );

    const working = yield* Effect.forkChild(
      unlessTaken(Effect.andThen(step, doing("next step")), Effect.succeed("taken")),
    );
    yield* Deferred.await(started);
    const taking = yield* Effect.forkChild(takeOver(doing("theirs")));
    yield* Effect.yieldNow;
    expect(isTaken()).toBe(false);
    yield* Deferred.succeed(finish, undefined);

    expect(yield* Fiber.join(working)).toBe("taken");
    yield* Fiber.join(taking);
    expect(did).toEqual(["step", "theirs"]);
    expect(isTaken()).toBe(true);
    expect(yield* unlessTaken(doing("more"), Effect.succeed("taken"))).toBe("taken");

    yield* handBack(doing("back"));
    expect(yield* handBack(doing("back again"))).toBeNull();
    yield* unlessTaken(doing("more"), Effect.void);
    expect(did).toEqual(["step", "theirs", "back", "more"]);
    expect(wasTaken()).toBe(true);
  }),
);
