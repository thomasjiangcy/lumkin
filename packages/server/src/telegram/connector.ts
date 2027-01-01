import { Context, Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

import type { Words } from "@lumkin/words/en.ts";
import type { Connector } from "#connections/connectors.ts";
import { Telegram } from "#telegram/telegram.ts";
import { Control } from "#control/control.ts";
import { othersLinked, unlinkMember } from "#control/linked.ts";
import { isOperator } from "#control/members.ts";
import { publicUrl } from "#login/public-url.ts";
import { Member } from "#member/member.ts";
import type { Sections } from "#prompt/sections.ts";
import { nowConnected } from "#thread/answers.ts";
import { closeAnswered } from "#external/closing.ts";
import { channelThrough } from "./channel.ts";
import { addressFor } from "./nook-setup.ts";
import { pairedBot } from "./pairing.ts";

const section = (text: string): Sections => [{ name: "Telegram", text }];

const nooksInGroups = (username: string, origin: string) =>
  origin.startsWith("https://")
    ? `\n\nNooks shared with a group open from a button there once the bot has this Lumkin's address. The owner sets it once, by hand: send /mybots to @BotFather, pick @${username}, tap Bot Settings, Configure Mini App, Enable Mini App, then paste ${addressFor(origin)}.`
    : "";

const instructions = Effect.gen(function* () {
  if (!(yield* isOperator)) {
    return Option.match(yield* pairedBot, {
      onNone: () => [],
      onSome: ({ username }) =>
        section(`The owner can talk to you on Telegram, through the bot @${username}.`),
    });
  }

  const { origin } = yield* publicUrl;

  return Option.match(yield* Effect.flatMap(Telegram, ({ bot }) => bot), {
    onNone: () => [],
    onSome: ({ username }) =>
      section(
        `The owner connected their Telegram bot, @${username}. Connecting "telegram" again replaces it, so only do that when they want a different bot.${nooksInGroups(username, origin)}`,
      ),
  });
}).pipe(Effect.orDie);

const blockedReason = Effect.gen(function* () {
  if (yield* isOperator) {
    return Option.none();
  }
  const paired = yield* pairedBot;

  if (Option.isSome(paired)) {
    return Option.some(
      `The owner already talks to you on Telegram, at https://t.me/${paired.value.username}.`,
    );
  }
  const bot = yield* Effect.flatMap(Telegram, ({ bot }) => bot);

  return Option.exists(bot, ({ refused }) => !refused)
    ? Option.none()
    : Option.some(
        "There's no working Telegram bot here. Only the person who runs this Lumkin can connect one.",
      );
}).pipe(Effect.orDie);

const connections = Effect.gen(function* () {
  const operator = yield* isOperator;
  const paired = yield* pairedBot;
  const bot = operator ? yield* Effect.flatMap(Telegram, ({ bot }) => bot) : paired;
  const { id } = yield* Member;
  const others = yield* othersLinked("telegram", id);

  return Option.toArray(bot).map(({ username, refused }) => ({
    kind: "telegram" as const,
    account: username,
    canReconnect: operator,
    refused,
    paired: Option.isSome(paired),
    ends: operator ? (others ? ("everyone" as const) : ("bot" as const)) : ("pairing" as const),
  }));
}).pipe(Effect.orDie);

const stopped = Effect.gen(function* () {
  const operator = yield* isOperator;
  const bot = operator ? yield* Effect.flatMap(Telegram, ({ bot }) => bot) : yield* pairedBot;

  return Option.toArray(bot).flatMap(({ username, refused, refusedAt = 0 }) =>
    refused
      ? [
          {
            key: `telegram-refused:${username}:${refusedAt}`,
            text: (words: Words, page: string) =>
              operator
                ? words.channelStoppedBotRefused({ page })
                : words.channelStoppedByOwner({ app: "Telegram" }),
          },
        ]
      : [],
  );
}).pipe(Effect.orDie);

const groupPrivacyOn = (username: string) =>
  ` Telegram wouldn't turn off the bot's Group Privacy, so in groups you only get messages that mention you. Tell the owner: they can send /setprivacy to @BotFather, pick @${username}, then Disable.`;

export const connectedResult = (username: string, groupPrivacy = false) =>
  `The owner paired their Telegram account with the bot @${username}, at https://t.me/${username}. Their messages to it reach you in a thread of its own, and your replies there go back to them on Telegram.${groupPrivacy ? groupPrivacyOn(username) : ""}`;

export const telegramConnected = Effect.fn("telegram.connected")(
  (username: string, groupPrivacy = false) =>
    nowConnected({ kind: "telegram", account: username }, connectedResult(username, groupPrivacy)),
);

export const largeFilesResult =
  "The owner set up downloading files over 20 MB from Telegram. Call thread__fetch_files again for the ones they sent.";

export const largeFilesAllowed = Effect.fn("telegram.largeFilesAllowed")(() =>
  nowConnected({ kind: "large-files" }, largeFilesResult),
);

export const disconnectedResult = (account: string) =>
  `The owner disconnected Telegram, which they used through @${account}. Nothing you say in a Telegram thread reaches them on Telegram now.`;

const disconnect = Effect.fn("telegram.connector.disconnect")(function* (account: string) {
  const telegram = yield* Telegram;
  const { id } = yield* Member;
  const bot = yield* telegram.bot;

  yield* (yield* isOperator) ? telegram.forget : unlinkMember("telegram", id);

  return {
    result: disconnectedResult(account),
    ...(Option.isSome(bot)
      ? { afterwards: closeAnswered(channelThrough(telegram, bot.value)) }
      : {}),
  };
}, Effect.orDie);

export const telegramConnector = Effect.map(
  Effect.context<Telegram | SqlClient.SqlClient | Control | Member>(),
  (context): Connector => ({
    name: "telegram",
    about: '"telegram" is for talking to you on Telegram.',
    brings: ["phone"],
    blockedReason: Effect.provide(blockedReason, context),
    instructions: Effect.provide(instructions, context),
    connections: Effect.provide(connections, context),
    stopping: {
      stopped: Effect.provide(stopped, context),
      changes: Context.get(context, Telegram).changes,
    },
    disconnect: (account) =>
      Effect.map(Effect.provide(disconnect(account), context), ({ afterwards, ...rest }) => ({
        ...rest,
        ...(afterwards === undefined ? {} : { afterwards: Effect.provide(afterwards, context) }),
      })),
  }),
);
