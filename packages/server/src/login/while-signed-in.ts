import { Effect, Option, Redacted, Stream } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { SessionCookie } from "@lumkin/api/login.ts";
import { isForPages, Updates } from "#updates.ts";
import { hashOf } from "./links.ts";
import { memberWith } from "./sessions.ts";

export const sessionToken = Effect.map(
  HttpApiBuilder.securityDecode(SessionCookie),
  Redacted.value,
);

export const updatesWhileSignedIn = Effect.gen(function* () {
  const token = yield* sessionToken;
  const updates = yield* Effect.flatMap(Updates, ({ listen }) => listen(hashOf(token)));

  return Option.isSome(yield* Effect.orDie(memberWith(token)))
    ? Stream.filter(updates, isForPages)
    : Stream.empty;
});
