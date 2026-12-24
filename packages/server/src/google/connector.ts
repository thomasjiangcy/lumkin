import { Effect, Option } from "effect";

import type { Connector } from "#connections/connectors.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { Control } from "#control/control.ts";
import { isOperator } from "#control/members.ts";
import { Member } from "#member/member.ts";

const blockedReason = Effect.gen(function* () {
  const { client } = yield* GoogleSetup;

  return Option.isSome(yield* client) || (yield* isOperator)
    ? Option.none()
    : Option.some(
        "Google isn't set up here yet. Only the person who runs this Lumkin can set it up, once for everyone.",
      );
}).pipe(Effect.orDie);

export const googleConnector = Effect.map(
  Effect.context<GoogleSetup | Control | Member>(),
  (context): Connector => ({
    name: "google",
    about:
      '"google" is Gmail and Calendar, for one Google account at a time: ask again to add another. Once connected, its calendars are used through the calendar tools, and its email through the codemode tool.',
    blockedReason: Effect.provide(blockedReason, context),
  }),
);
