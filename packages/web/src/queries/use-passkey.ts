import { Effect } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";

import { askToSign } from "./passkey-reply.ts";

export const usePasskey = Effect.map(HttpApiClient.make(LumkinApi), (lumkin) =>
  Effect.gen(function* () {
    const options = yield* lumkin.signIn.options();

    return yield* askToSign(PublicKeyCredential.parseRequestOptionsFromJSON(options));
  }),
);
