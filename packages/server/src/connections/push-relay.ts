import { Context, Duration, Effect, Layer } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import type { RelayNotification } from "@lumkin/api/relay.ts";
import { DeviceGone, PushRefused, PushUnavailable } from "./apple-push.ts";

const refusals = new Set([400, 413, 422]);

const waitIn = (header: string | undefined) =>
  header !== undefined && /^\d{1,6}$/.test(header) ? Duration.seconds(Number(header)) : undefined;

const make = Effect.fn("pushRelay.make")(function* (url: string) {
  const client = yield* HttpClient.HttpClient;

  return PushRelay.of({
    send: Effect.fn("pushRelay.send")(function* (notification) {
      const { status, headers } = yield* HttpClientRequest.post(`${url}/v1/send`).pipe(
        HttpClientRequest.bodyJsonUnsafe(notification),
        client.execute,
        Effect.timeout(Duration.seconds(20)),
        Effect.mapError(() => new PushUnavailable({})),
      );

      if (status === 204) {
        return;
      }
      if (status === 410) {
        return yield* new DeviceGone();
      }
      if (refusals.has(status)) {
        return yield* new PushRefused({ reason: String(status) });
      }

      return yield* new PushUnavailable({ retryAfter: waitIn(headers["retry-after"]) });
    }),
  });
});

export class PushRelay extends Context.Service<
  PushRelay,
  {
    readonly send: (
      notification: typeof RelayNotification.Type,
    ) => Effect.Effect<void, PushRefused | PushUnavailable | DeviceGone>;
  }
>()("lumkin/connections/PushRelay") {
  static readonly layerAt = (url: string) =>
    Layer.effect(PushRelay, make(url)).pipe(Layer.provide(FetchHttpClient.layer));

  static readonly layer = PushRelay.layerAt("https://push.heylumkin.com");
}
