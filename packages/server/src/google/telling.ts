import { Clock, Effect, Layer, Stream } from "effect";

import { Google } from "#connections/google.ts";
import { publicUrl } from "#login/public-url.ts";
import { inTheDay } from "#looks/times.ts";
import { privateThread } from "#notifications/place.ts";
import { ownersZone } from "#settings.ts";
import { sayOnce } from "#thread/own-messages.ts";
import { Updates } from "#updates.ts";
import { ownersWords } from "#words.ts";

const tellRefused = Effect.fn("google.tellRefused")(function* () {
  const { refused } = yield* Google;
  const { send } = yield* Updates;

  if ((yield* refused).length === 0) {
    return;
  }
  yield* send({ type: "connections-changed" });

  const now = yield* Clock.currentTimeMillis;

  yield* Effect.sleep(inTheDay(now, yield* ownersZone) - now);

  const words = yield* ownersWords;
  const { origin } = yield* publicUrl;

  yield* Effect.forEach(
    yield* refused,
    Effect.fnUntraced(function* ({ account, at }) {
      yield* sayOnce(
        `google-refused:${account}:${at}`,
        yield* privateThread(),
        words.googleRefused({ account, page: origin }),
      );
    }),
    { discard: true },
  );
});

export const TellGoogleRefused = Layer.effectDiscard(
  Effect.gen(function* () {
    const { changes } = yield* Google;

    yield* changes.pipe(
      Stream.runForEach(() =>
        tellRefused().pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Couldn't say that Google refused a sign-in", cause),
          ),
        ),
      ),
      Effect.forkScoped,
    );
  }),
);
