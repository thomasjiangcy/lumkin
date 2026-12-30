import { Context, Effect, Option, Stream } from "effect";
import type { SqlClient } from "effect/sql";

import type { WhatsAppProblem } from "@lumkin/api/connections/whatsapp.ts";
import type { Words } from "@lumkin/words/en.ts";
import type { Connector } from "#connections/connectors.ts";
import type { Control } from "#control/control.ts";
import { othersLinked, unlinkMember } from "#control/linked.ts";
import { isOperator } from "#control/members.ts";
import { Member } from "#member/member.ts";
import { version } from "#version.ts";
import { pairedNumber } from "./pairing.ts";
import { provider, type Stopped, WhatsApp } from "./whatsapp.ts";

const problems: Readonly<Record<Stopped, typeof WhatsAppProblem.Type>> = {
  unlinked: "unlinked",
  "used-elsewhere": "unlinked",
  locked: "blocked",
  banned: "blocked",
  outdated: "outdated",
};

const inGroups =
  "To have you in a WhatsApp group, they add that number to it themselves, from the WhatsApp account they paired.";

const instructions = Effect.gen(function* () {
  const operator = yield* isOperator;
  const account = operator
    ? yield* Effect.flatMap(WhatsApp, ({ account }) => account)
    : yield* pairedNumber;

  return Option.toArray(account).map(({ number }) => ({
    name: "WhatsApp",
    text: operator
      ? `The owner gave you a WhatsApp number of your own, ${number}. Connecting "whatsapp" again replaces it, so only do that when they want a different number. WhatsApp unlinks you if the phone with that number isn't used for two weeks. ${inGroups}`
      : `The owner can talk to you on WhatsApp, at ${number}. ${inGroups}`,
  }));
}).pipe(Effect.orDie);

const blockedReason = Effect.gen(function* () {
  if (yield* isOperator) {
    return Option.none();
  }
  const paired = yield* pairedNumber;

  if (Option.isSome(paired)) {
    return Option.some(`The owner already talks to you on WhatsApp, at ${paired.value.number}.`);
  }
  const account = yield* Effect.flatMap(WhatsApp, ({ account }) => account);

  return Option.exists(account, ({ stopped }) => stopped === undefined)
    ? Option.none()
    : Option.some(
        "There's no working WhatsApp number here. Only the person who runs this Lumkin can connect one.",
      );
}).pipe(Effect.orDie);

const connections = Effect.gen(function* () {
  const operator = yield* isOperator;
  const paired = yield* pairedNumber;
  const account = operator ? yield* Effect.flatMap(WhatsApp, ({ account }) => account) : paired;
  const { id } = yield* Member;
  const others = yield* othersLinked(provider, id);

  return Option.toArray(account).map(({ number, stopped }) => ({
    kind: "whatsapp" as const,
    account: number,
    canReconnect: operator,
    problem: stopped === undefined ? null : problems[stopped],
    paired: Option.isSome(paired),
    ends: operator ? (others ? ("everyone" as const) : ("number" as const)) : ("pairing" as const),
  }));
}).pipe(Effect.orDie);

const saying = (words: Words, stopped: Stopped, page: string) => {
  switch (problems[stopped]) {
    case "unlinked":
      return words.channelStoppedUnlinked({ page });
    case "blocked":
      return words.channelStoppedBlocked({ page });
    case "outdated":
      return words.channelStoppedOutdated({ page });
  }
};

const stopped = Effect.gen(function* () {
  const operator = yield* isOperator;
  const account = operator
    ? yield* Effect.flatMap(WhatsApp, ({ account }) => account)
    : yield* pairedNumber;

  return Option.toArray(account).flatMap(({ id, stopped }) =>
    stopped === undefined
      ? []
      : [
          {
            key: `whatsapp-stopped:${id}:${stopped}${stopped === "outdated" ? `:${version}` : ""}`,
            text: (words: Words, page: string) =>
              operator
                ? saying(words, stopped, page)
                : words.channelStoppedByOwner({ app: "WhatsApp" }),
          },
        ],
  );
}).pipe(Effect.orDie);

const disconnect = Effect.fn("whatsapp.connector.disconnect")(function* (number: string) {
  const { id } = yield* Member;

  yield* (yield* isOperator)
    ? Effect.flatMap(WhatsApp, ({ forget }) => forget)
    : unlinkMember(provider, id);

  return {
    result: `The owner disconnected WhatsApp, where they reached you at ${number}. Nothing you say in a WhatsApp thread reaches them on WhatsApp now.`,
  };
}, Effect.orDie);

export const whatsAppConnector = Effect.map(
  Effect.context<WhatsApp | SqlClient.SqlClient | Control | Member>(),
  (context): Connector => ({
    name: "whatsapp",
    about:
      '"whatsapp" is for talking to you on WhatsApp. It needs a phone number of your own. The card links to what WhatsApp says about unofficial apps, which they should read first.',
    brings: ["phone"],
    blockedReason: Effect.provide(blockedReason, context),
    instructions: Effect.provide(instructions, context),
    connections: Effect.provide(connections, context),
    stopping: {
      stopped: Effect.provide(stopped, context),
      changes: Stream.map(Context.get(context, WhatsApp).changes, () => undefined),
    },
    disconnect: (account) => Effect.provide(disconnect(account), context),
  }),
);
