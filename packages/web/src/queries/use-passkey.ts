import { Effect } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";

import { askToSign } from "./passkey-reply.ts";

export const usePasskeyOf = Effect.map(
  HttpApiClient.make(LumkinApi),
  (lumkin) => (ids: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const options = yield* lumkin.signIn.options();
      const allowCredentials = ids.map((id) => ({ id, type: "public-key" }));

      return yield* askToSign(
        PublicKeyCredential.parseRequestOptionsFromJSON({ ...options, allowCredentials }),
      );
    }),
);

export const usePasskey = Effect.map(usePasskeyOf, (use) => use([]));
