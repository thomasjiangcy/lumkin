import { Data, Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { AuthenticationResponse } from "@lumkin/api/login.ts";

export class NoPasskeyUsed extends Data.TaggedError("NoPasskeyUsed") {}

export const usePasskey = Effect.map(HttpApiClient.make(LumkinApi), (lumkin) =>
  Effect.gen(function* () {
    const options = yield* lumkin.signIn.options();
    const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(options);
    const credential = yield* Effect.tryPromise({
      try: () => navigator.credentials.get({ publicKey }),
      catch: () => new NoPasskeyUsed(),
    });

    if (!(credential instanceof PublicKeyCredential)) {
      return yield* new NoPasskeyUsed();
    }

    return yield* Schema.decodeUnknownEffect(AuthenticationResponse)(credential.toJSON());
  }),
);
