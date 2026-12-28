import { Context, Effect, Layer, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";

export class Updates extends Context.Service<Updates>()("lumkin/Updates", {
  make: Effect.gen(function* () {
    const { updates } = yield* HttpApiClient.make(LumkinApi);
    const shared = yield* Stream.share(Stream.unwrap(updates.listen()), {
      capacity: "unbounded",
      replay: 1,
    });

    return {
      listen: shared.pipe(
        Stream.zipWithIndex,
        Stream.map(([update, index]) => (index === 0 ? { type: "listening" as const } : update)),
      ),
    };
  }),
}) {
  static readonly layer = Layer.effect(this, this.make);
}
