import { Effect } from "effect";

import { type Connector, unlessOperator } from "#connections/connectors.ts";
import { Control } from "#control/control.ts";
import { isOperator } from "#control/members.ts";
import { Member } from "#member/member.ts";
import { Backups } from "./backups.ts";

const connections = Effect.gen(function* () {
  const now = yield* Effect.flatMap(Backups, ({ status }) => status);

  return now._tag === "On" && (yield* Effect.orDie(isOperator))
    ? [{ kind: "backups" as const, name: now.name, paired: false as const }]
    : [];
});

const turnOff = Effect.gen(function* () {
  yield* Effect.flatMap(Backups, ({ turnOff }) => turnOff);

  return {
    result:
      "The owner turned off backups. Nothing new is backed up from now on. The ones they have stay in the bucket, and connecting the same bucket again carries on with them.",
  };
});

export const backupsConnector = Effect.map(
  Effect.context<Backups | Control | Member>(),
  (context): Connector => ({
    name: "backups",
    about:
      "\"backups\" copies everything this Lumkin keeps, for everyone here, to a bucket of the owner's own on any S3-compatible storage, such as Cloudflare R2. It's encrypted, and if the server breaks at most about the last 15 minutes are lost. They get a recovery code to save, and never share it with you. The card is also where they change the bucket or its key, or see the code again. Before they fill it in, tell them in one short line to use a new, private bucket only for this, with a key that opens no other bucket.",
    blockedReason: Effect.provide(
      unlessOperator("Only the person who runs this Lumkin can set up backups, for everyone."),
      context,
    ),
    connections: Effect.provide(connections, context),
    disconnect: () => Effect.provide(turnOff, context),
  }),
);
