import { Effect } from "effect";

import { type Connector, unlessOperator } from "#connections/connectors.ts";
import { Control } from "#control/control.ts";
import { Member } from "#member/member.ts";

export const filesConnector = Effect.map(
  Effect.context<Control | Member>(),
  (context): Connector => ({
    name: "files",
    about:
      '"files" is where the files people send are kept: on this server, or in the owner\'s own S3-compatible bucket. The card is also how they see a move under way, move files back, or delete old copies. Before they fill it in, tell them in one short line to use a new, private bucket only for this, with a key that opens no other bucket.',
    blockedReason: Effect.provide(
      unlessOperator(
        "Only the person who runs this Lumkin can choose where files are kept, for everyone.",
      ),
      context,
    ),
  }),
);
