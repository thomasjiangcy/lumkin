import { Context, Effect, Layer, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import type { Linking } from "@lumkin/api/connections/whatsapp.ts";

type Step = typeof Linking.Type;

const unavailable: Step = { type: "failed", why: "unavailable" };

export class LinkWhatsApp extends Context.Service<
  LinkWhatsApp,
  { readonly steps: Stream.Stream<Step> }
>()("web/LinkWhatsApp") {
  static readonly layer = Layer.effect(
    LinkWhatsApp,
    Effect.map(HttpApiClient.make(LumkinApi), ({ whatsapp }) => ({
      steps: Stream.unwrap(whatsapp.link()).pipe(Stream.catchCause(() => Stream.make(unavailable))),
    })),
  );
}
