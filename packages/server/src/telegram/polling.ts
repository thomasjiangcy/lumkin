import { Context, Duration, Effect, Layer, Option, Stream } from "effect";

import { type Bot, Telegram, type Update } from "#connections/telegram.ts";
import {
  accountOwner,
  giveGroup,
  groupOwner,
  linkAccount,
  moveNooks,
  pairingWith,
} from "#control/linked.ts";
import { Members } from "#member/members.ts";
import { type Action, Inbox } from "./inbox.ts";

const provider = "telegram";
const away = new Set(["left", "kicked"]);
const groups = new Set(["group", "supergroup"]);

const inboxOf = Effect.fnUntraced(function* (memberId: string) {
  const { open } = yield* Members;

  return Context.get(yield* open(memberId), Inbox);
}, Effect.scoped);

const pair = Effect.fn("telegram.pair")(function* (
  username: string,
  code: string,
  user: { readonly id: number; readonly name: string },
) {
  const account = String(user.id);
  const link = yield* pairingWith(provider, code);

  if (Option.isNone(link)) {
    return null;
  }
  const { memberId, expired } = link.value;
  const inbox = yield* inboxOf(memberId);
  const words = yield* inbox.words;

  if (expired) {
    return words.telegramChatLinkExpired;
  }
  if (Option.exists(yield* accountOwner(provider, account), (other) => other !== memberId)) {
    return words.telegramChatTaken;
  }

  yield* inbox.knowOwner(account, user.name);
  yield* linkAccount(provider, account, memberId);
  yield* inbox.connected(username);

  return words.telegramChatPaired;
});

const ownerOfGroup = Effect.fnUntraced(function* (chatId: number, upgradedFrom?: number) {
  const owner = yield* groupOwner(provider, String(chatId));

  if (upgradedFrom !== undefined) {
    yield* moveNooks(provider, String(upgradedFrom), String(chatId));
  }
  if (Option.isSome(owner) || upgradedFrom === undefined) {
    return owner;
  }
  const before = yield* groupOwner(provider, String(upgradedFrom));

  if (Option.isSome(before)) {
    yield* giveGroup(provider, String(chatId), before.value);
  }
  return before;
});

interface Route {
  readonly memberId: Option.Option<string>;
  readonly action?: Action;
}

const nobody: Route = { memberId: Option.none() };

const route = Effect.fn("telegram.route")(function* (username: string, update: Update) {
  const {
    callback_query: query,
    my_chat_member: membership,
    edited_message: edit,
    message,
  } = update;

  if (query !== undefined) {
    const memberId = yield* accountOwner(provider, String(query.from.id));

    return { memberId, action: { kind: "acknowledge", id: query.id } } satisfies Route;
  }
  if (membership !== undefined && membership.chat.type === "private") {
    return { memberId: yield* accountOwner(provider, String(membership.chat.id)) };
  }
  if (membership !== undefined) {
    const { chat, from, old_chat_member: before, new_chat_member: after } = membership;

    if (!away.has(before.status) || away.has(after.status)) {
      return nobody;
    }
    const memberId = yield* accountOwner(provider, String(from.id));

    if (Option.isNone(memberId)) {
      return { memberId, action: { kind: "leave", chatId: chat.id } } satisfies Route;
    }
    if (!groups.has(chat.type)) {
      return nobody;
    }
    yield* giveGroup(provider, String(chat.id), memberId.value);

    return { memberId };
  }
  if (edit !== undefined) {
    return {
      memberId: groups.has(edit.chat.type)
        ? yield* groupOwner(provider, String(edit.chat.id))
        : edit.from === undefined
          ? Option.none()
          : yield* accountOwner(provider, String(edit.from.id)),
    };
  }
  if (message !== undefined && groups.has(message.chat.type)) {
    return { memberId: yield* ownerOfGroup(message.chat.id, message.migrate_from_chat_id) };
  }
  if (message === undefined || message.chat.type !== "private" || message.from === undefined) {
    return nobody;
  }
  const { id, first_name: name } = message.from;
  const code = /^\/start (\S+)$/.exec(message.text ?? "")?.[1];

  if (code === undefined) {
    return message.text === "/start"
      ? nobody
      : { memberId: yield* accountOwner(provider, String(id)) };
  }
  const text = yield* pair(username, code, { id, name });

  return text === null
    ? nobody
    : ({
        memberId: Option.none(),
        action: { kind: "reply", chatId: message.chat.id, text },
      } satisfies Route);
});

const follow = Effect.fnUntraced(function* (
  username: string,
  update: Update,
  { memberId, action }: Route,
) {
  return Option.isSome(memberId)
    ? yield* Effect.flatMap(inboxOf(memberId.value), ({ take }) => take(username, update))
    : Option.fromUndefinedOr(action);
});

export const answer = Effect.fn("telegram.answer")(function* (username: string, update: Update) {
  return yield* follow(username, update, yield* route(username, update));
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

const orNothing = <A, E, R>(effect: Effect.Effect<A, E, R>, otherwise: A) =>
  Effect.catchCause(effect, (cause) =>
    Effect.as(Effect.logWarning("Couldn't handle a Telegram update", cause), otherwise),
  );

const handle = Effect.fn("telegram.handle")(function* (
  telegram: typeof Telegram.Service,
  bot: Bot,
  updates: ReadonlyArray<Update>,
) {
  const work = new Map<string, Array<{ readonly update: Update; readonly route: Route }>>();

  for (const update of updates) {
    const routed = yield* orNothing(route(bot.username, update), nobody);
    const key = Option.getOrElse(routed.memberId, () => "");

    work.set(key, [...(work.get(key) ?? []), { update, route: routed }]);
  }
  yield* Effect.forEach(
    work.values(),
    Effect.forEach(
      ({ update, route }) => {
        const handled = orNothing(follow(bot.username, update, route), Option.none()).pipe(
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.void,
              onSome: (action) => act(telegram, bot, action),
            }),
          ),
        );

        return update.callback_query === undefined ? handled : Effect.uninterruptible(handled);
      },
      { discard: true },
    ),
    { concurrency: "unbounded", discard: true },
  );
});

const poll = Effect.fn("telegram.poll")(function* (telegram: typeof Telegram.Service, bot: Bot) {
  let offset: number | undefined;

  while (true) {
    const updates = yield* telegram.updates(bot.token, offset).pipe(
      Effect.catchTags({
        TelegramUnavailable: ({ retryAfter }) =>
          Effect.as(Effect.sleep(retryAfter ?? Duration.seconds(5)), []),
        TokenRefused: () => Effect.andThen(Effect.orDie(telegram.refused(bot.token)), Effect.never),
      }),
    );
    const last = updates.at(-1);

    if (last !== undefined) {
      yield* handle(telegram, bot, updates);
      offset = last.update_id + 1;
    }
  }
});

export const Polling = Layer.effectDiscard(
  Effect.gen(function* () {
    const telegram = yield* Telegram;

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
      Effect.forkScoped,
    );
  }),
);
