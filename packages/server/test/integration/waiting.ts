import { Duration, Effect, Schedule } from "effect";

export const soon = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.retry(Schedule.spaced(Duration.millis(50))),
    Effect.timeout(Duration.seconds(30)),
  );

export const until = (done: () => boolean) =>
  soon(Effect.suspend(() => (done() ? Effect.void : Effect.fail("Not yet"))));
