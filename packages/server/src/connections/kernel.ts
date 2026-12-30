import { Context, Effect, Layer, type Option, type Redacted } from "effect";
import { HttpClient } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { kernelApi } from "#kernel/api.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";

const secretName = "kernel";

const make = Effect.fnUntraced(function* (url: string) {
  const secrets = yield* SecretStore;
  const client = yield* HttpClient.HttpClient;

  return {
    key: secrets.get(secretName),
    connect: (key: Redacted.Redacted<string>) => secrets.set(secretName, key),
    forget: secrets.remove(secretName),
    ...kernelApi(url, client),
  };
});

export class Kernel extends Context.Service<
  Kernel,
  {
    readonly key: Effect.Effect<Option.Option<Redacted.Redacted<string>>, SecretError>;
    readonly connect: (key: Redacted.Redacted<string>) => Effect.Effect<void, SecretError>;
    readonly forget: Effect.Effect<void, SecretError>;
  } & ReturnType<typeof kernelApi>
>()("lumkin/connections/Kernel") {
  static readonly layerAt = (url: string) =>
    Layer.effect(Kernel, make(url)).pipe(
      Layer.provide([FetchHttpClient.layer, LocalSecrets.layer]),
    );

  static readonly layer = Kernel.layerAt("https://api.onkernel.com");
}
