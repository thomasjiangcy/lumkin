import { Clock, Effect, Layer, Stream } from "effect";

import { publicUrl } from "#login/public-url.ts";
import { inTheDay } from "#looks/times.ts";
import { privateThread } from "#notifications/place.ts";
import { ownersZone } from "#settings.ts";
import { sayOnce } from "#thread/own-messages.ts";
import { Updates } from "#updates.ts";
import { ownersWords } from "#words.ts";
import { Connectors } from "./connectors.ts";

const stoppedNow = Effect.gen(function* () {
  const all = yield* Effect.forEach(
    yield* Connectors,
    ({ stopping }) => stopping?.stopped ?? Effect.succeed([]),
  );

  return all.flat();
});

const tellStopped = Effect.fn("connections.tellStopped")(function* () {
  if ((yield* stoppedNow).length === 0) {
    return;
  }
  yield* Effect.flatMap(Updates, ({ send }) => send({ type: "connections-changed" }));

  const now = yield* Clock.currentTimeMillis;

  yield* Effect.sleep(inTheDay(now, yield* ownersZone) - now);

  const words = yield* ownersWords;
  const { origin } = yield* publicUrl;

  yield* Effect.forEach(
    yield* stoppedNow,
    Effect.fnUntraced(function* ({ key, text }) {
      yield* sayOnce(key, yield* privateThread(), text(words, origin));
    }),
    { discard: true },
  );
});

export const TellStopped = Layer.effectDiscard(
  Effect.gen(function* () {
    const changes = (yield* Connectors).flatMap(({ stopping }) =>
      stopping === undefined ? [] : [stopping.changes],
    );

    yield* Stream.mergeAll(changes, { concurrency: "unbounded" }).pipe(
      Stream.runForEach(() =>
        tellStopped().pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Couldn't say that a connection stopped working", cause),
          ),
        ),
      ),
      Effect.forkScoped,
    );
  }),
);
