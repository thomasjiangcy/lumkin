import { Duration, Effect, Layer, Option, Stream } from "effect";
import type { SqlClient } from "effect/sql";

import { disconnect } from "#connections/disconnect.ts";
import { type Bot, Telegram, type Update } from "#connections/telegram.ts";
import { setBlocked, threadFor } from "#external/threads.ts";
import { isOwner } from "#people.ts";
import { decline, switchModel, useFreeSearch } from "#thread/answers.ts";
import { askGroup, connectedAsks } from "#thread/asks.ts";
import { threadChanged } from "#thread/events.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { Updates } from "#updates.ts";
import { pressed } from "./cards.ts";
import { received, receivedInGroup } from "./messages.ts";
import { pair } from "./pairing.ts";

export const pairedWords =
  "Hi, it's Lumkin. You're paired, so I'll know it's you here. Message me here as you would on Lumkin's page.";

export const expiredWords = "That link has expired. Open the new one from Lumkin's page.";

export const connectedResult = (username: string) =>
  `The owner connected their Telegram bot, @${username}, at https://t.me/${username}, and paired their Telegram account with it. Their messages to it reach you in a thread of its own, and your replies there go back to them on Telegram.`;

export const telegramConnected = Effect.fn("telegram.connected")(function* (username: string) {
  const waited = yield* connectedAsks(
    "telegram",
    { kind: "telegram", account: username },
    connectedResult(username),
  );
  const { send } = yield* Updates;

  yield* send({ type: "connections-changed" });
  if (waited.length > 0) {
    yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
    yield* Effect.forEach(waited, threadChanged, { discard: true });
  }
});

export type Action =
  | { readonly kind: "reply"; readonly chatId: number; readonly text: string }
  | { readonly kind: "leave"; readonly chatId: number }
  | { readonly kind: "acknowledge"; readonly id: string; readonly text?: string };

export const stillConnectedWords = "Google didn't answer, so it's still connected. Try again.";

const press = Effect.fn("telegram.press")(function* (data: string | undefined) {
  const button = pressed(data);

  if (button === null) {
    return {};
  }
  const group = yield* askGroup(button.askId);

  if (Option.isNone(group)) {
    return {};
  }
  const { thread, first, rest } = group.value;

  switch (button.answer) {
    case "decline":
      yield* decline(
        thread,
        [first, ...rest].map(({ toolCallId }) => toolCallId),
      );
      return {};
    case "search":
      yield* useFreeSearch();
      return {};
    case "switch":
      yield* switchModel(thread, first.toolCallId);
      return {};
    case "disconnect":
      return yield* disconnect(thread, first.toolCallId).pipe(
        Effect.as({}),
        Effect.catchTag("GoogleUnreachable", () => Effect.succeed({ text: stillConnectedWords })),
      );
  }
});

const away = new Set(["left", "kicked"]);
const groups = new Set(["group", "supergroup"]);

export const answer = Effect.fn("telegram.answer")(function* (username: string, update: Update) {
  const query = update.callback_query;

  if (query !== undefined) {
    const said = (yield* isOwner("telegram", String(query.from.id)))
      ? yield* press(query.data)
      : {};

    return Option.some<Action>({ kind: "acknowledge", id: query.id, ...said });
  }
  const membership = update.my_chat_member;

  if (membership !== undefined && membership.chat.type === "private") {
    const blocked = membership.new_chat_member.status === "kicked";
    const thread = yield* setBlocked("telegram", String(membership.chat.id), blocked);

    if (Option.isSome(thread)) {
      yield* threadChanged(thread.value);
    }
    return Option.none<Action>();
  }
  if (membership !== undefined) {
    const joined =
      away.has(membership.old_chat_member.status) && !away.has(membership.new_chat_member.status);

    if (joined && !(yield* isOwner("telegram", String(membership.from.id)))) {
      return Option.some<Action>({ kind: "leave", chatId: membership.chat.id });
    }
    if (joined && groups.has(membership.chat.type)) {
      yield* threadFor("telegram", String(membership.chat.id), "shared");
    }
    return Option.none<Action>();
  }
  const message = update.message;

  if (message !== undefined && groups.has(message.chat.type)) {
    yield* receivedInGroup(username, update);
    return Option.none<Action>();
  }
  if (message === undefined || message.chat.type !== "private" || message.from === undefined) {
    return Option.none<Action>();
  }
  const code = /^\/start (\S+)$/.exec(message.text ?? "")?.[1];

  if (code === undefined) {
    if (message.text !== "/start" && (yield* isOwner("telegram", String(message.from.id)))) {
      yield* received(update);
    }
    return Option.none<Action>();
  }
  const result = yield* pair(code, { id: message.from.id, name: message.from.first_name });

  if (result === "unknown") {
    return Option.none<Action>();
  }
  if (result === "paired") {
    yield* Effect.flatMap(Telegram, (telegram) => telegram.started());
    yield* telegramConnected(username);
  }

  return Option.some<Action>({
    kind: "reply",
    chatId: message.chat.id,
    text: result === "paired" ? pairedWords : expiredWords,
  });
});

const act = (telegram: typeof Telegram.Service, bot: Bot, action: Action) => {
  switch (action.kind) {
    case "reply":
      return telegram
        .sendMessage(bot.token, action.chatId, action.text)
        .pipe(Effect.catch(() => Effect.logWarning("Couldn't reply on Telegram")));
    case "leave":
      return telegram
        .leaveChat(bot.token, action.chatId)
        .pipe(Effect.catch(() => Effect.logWarning("Couldn't leave a Telegram group")));
    case "acknowledge":
      return telegram
        .answerButton(bot.token, action.id, action.text)
        .pipe(Effect.catch(() => Effect.logWarning("Couldn't answer a Telegram button")));
  }
};

export const refused = Effect.fn("telegram.refused")(function* (
  telegram: typeof Telegram.Service,
  bot: Bot,
) {
  yield* Effect.logWarning("Telegram turned down the bot's token, so Lumkin stopped using it");
  yield* Effect.orDie(telegram.refused(bot.token));
  yield* Effect.flatMap(Updates, ({ send }) => send({ type: "connections-changed" }));
});

const handle = Effect.fn("telegram.handle")(function* (
  telegram: typeof Telegram.Service,
  bot: Bot,
  update: Update,
) {
  const action = yield* answer(bot.username, update).pipe(
    Effect.catchCause((cause) =>
      Effect.as(
        Effect.logWarning("Couldn't handle a Telegram update", cause),
        Option.none<Action>(),
      ),
    ),
  );

  if (Option.isSome(action)) {
    yield* act(telegram, bot, action.value);
  }
});

const poll = Effect.fn("telegram.poll")(function* (telegram: typeof Telegram.Service, bot: Bot) {
  let offset: number | undefined;

  while (true) {
    const updates = yield* telegram.updates(bot.token, offset).pipe(
      Effect.catchTags({
        TelegramUnavailable: ({ retryAfter }) =>
          Effect.as(Effect.sleep(retryAfter ?? Duration.seconds(5)), []),
        TokenRefused: () => Effect.andThen(refused(telegram, bot), Effect.never),
      }),
    );

    for (const update of updates) {
      const handled = handle(telegram, bot, update);

      yield* update.callback_query === undefined ? handled : Effect.uninterruptible(handled);
      offset = update.update_id + 1;
    }
  }
});

export const Polling = Layer.effectDiscard(
  Effect.gen(function* () {
    const telegram = yield* Telegram;
    const context = yield* Effect.context<SqlClient.SqlClient | Wakeup | Updates | Telegram>();

    yield* telegram.changes.pipe(
      Stream.switchMap(() =>
        Stream.fromEffect(
          telegram.bot.pipe(
            Effect.orDie,
            Effect.flatMap(
              Option.match({
                onNone: () => Effect.never,
                onSome: (bot) => (bot.refused ? Effect.never : poll(telegram, bot)),
              }),
            ),
          ),
        ),
      ),
      Stream.runDrain,
      Effect.provide(context),
      Effect.forkScoped,
    );
  }),
);
