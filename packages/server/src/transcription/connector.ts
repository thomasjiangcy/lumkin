import { Effect } from "effect";

import { type Connector, unlessOperator } from "#connections/connectors.ts";
import { Control } from "#control/control.ts";
import { Member } from "#member/member.ts";

export const transcriptionConnector = Effect.map(
  Effect.context<Control | Member>(),
  (context): Connector => ({
    name: "transcription",
    about:
      '"transcription" turns audio into text for the owner and anyone they invited, on this server or through Cloudflare: they choose on the card.',
    blockedReason: Effect.provide(
      unlessOperator(
        "Only the person who runs this Lumkin can set up turning audio into text, once for everyone.",
      ),
      context,
    ),
  }),
);
