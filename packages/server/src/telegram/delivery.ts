import { Clock, Duration, Effect, FiberMap, Layer, Option, Queue, Schedule, Stream } from "effect";
import type { SqlClient } from "effect/sql";

import {
  type Bot,
  type Card,
  type MessageRefused,
  Telegram,
  type TelegramUnavailable,
  type TokenRefused,
} from "#connections/telegram.ts";
import {
  answeredCards,
  askedBefore,
  linkedState,
  linkedThreads,
  recordEdited,
  recordSent,
  sentFor,
  setBlocked,
  unsentReplies,
} from "#external/threads.ts";
import { ownersZone } from "#automations/automations.ts";
import type { Why } from "./failures.ts";
import { Search } from "#search/search.ts";
import { publicUrl } from "#login/public-url.ts";
import { ownerAccount } from "#people.ts";
import { openCards } from "#thread/asks.ts";
import { Updates } from "#updates.ts";
import {
  cardFor,
  closedText,
  failureNotice,
  groupFailedText,
  groupFailureNotice,
  runFailureNotice,
} from "./cards.ts";
import { refused } from "./polling.ts";
import { eventWords, headed, parts } from "./format.ts";

const provider = "telegram";

const backoff = Schedule.min([
  Schedule.exponential(Duration.seconds(1), 2),
  Schedule.spaced(Duration.minutes(5)),
]);

type Next = {
  readonly externalThreadId: string;
  readonly chatId: number;
  readonly eventId: string;
} & (
  | { readonly kind: "failed"; readonly name: string | null; readonly why: Why | null }
  | {
      readonly kind: "reply";
      readonly index: number;
      readonly html: string;
      readonly plain: string;
    }
);

export const nextPart = Effect.fn("telegram.nextPart")(function* (threadId: string, since = 0) {
  const linked = yield* linkedState(provider, threadId);

  if (Option.isNone(linked)) {
    return Option.none<Next>();
  }
  const { id, externalId } = linked.value;
  const at = { externalThreadId: id, chatId: Number(externalId) };

  for (const unsent of yield* unsentReplies(id, since)) {
    if (unsent.kind === "failed") {
      if (unsent.sent === 0) {
        return Option.some<Next>({
          ...at,
          kind: "failed",
          eventId: unsent.eventId,
          name: unsent.name,
          why: unsent.why,
        });
      }
      continue;
    }
    const { about } = unsent;
    const text =
      about === null
        ? unsent.text
        : [unsent.text, eventWords(about, yield* ownersZone, yield* Clock.currentTimeMillis)]
            .filter((words) => words !== "")
            .join("\n\n");
    const name = about?.title ?? unsent.name;
    const part = parts(name === null ? text : headed(name, text))[unsent.sent];

    if (part !== undefined) {
      return Option.some<Next>({
        ...at,
        kind: "reply",
        eventId: unsent.eventId,
        index: unsent.sent,
        ...part,
      });
    }
  }
  return Option.none<Next>();
});

type Linked = Option.Option.Value<Effect.Success<ReturnType<typeof linkedState>>>;

const typingChat = ({ externalId, working, asking }: Linked) =>
  working && !asking ? Option.some(Number(externalId)) : Option.none();

export const typingIn = Effect.fn("telegram.typingIn")(function* (threadId: string) {
  return Option.flatMap(yield* linkedState(provider, threadId), typingChat);
});

type Failure = TokenRefused | TelegramUnavailable | MessageRefused;

const persist = <A, R>(
  telegram: typeof Telegram.Service,
  bot: Bot,
  chatId: number,
  effect: Effect.Effect<A, Failure, R>,
) =>
  effect.pipe(
    Effect.tapError((error) =>
      error._tag === "TelegramUnavailable" || (error._tag === "MessageRefused" && !error.chatGone)
        ? Effect.andThen(
            Effect.logWarning("Couldn't send to Telegram, so Lumkin will try again"),
            error._tag === "TelegramUnavailable" && error.retryAfter !== undefined
              ? Effect.sleep(error.retryAfter)
              : Effect.void,
          )
        : Effect.void,
    ),
    Effect.retry({
      schedule: backoff,
      while: (error) =>
        error._tag === "TelegramUnavailable" ||
        (error._tag === "MessageRefused" && !error.chatGone),
    }),
    Effect.map(Option.some),
    Effect.catchTags({
      TokenRefused: () => Effect.as(refused(telegram, bot), Option.none<A>()),
      TelegramUnavailable: () => Effect.succeedNone,
      MessageRefused: () =>
        Effect.as(
          Effect.andThen(
            Effect.logWarning(
              "The bot can't message this chat anymore, so Lumkin stopped sending replies there",
            ),
            setBlocked(provider, String(chatId), true),
          ),
          Option.none<A>(),
        ),
    }),
  );

const closeCards = Effect.fn("telegram.closeCards")(function* (
  telegram: typeof Telegram.Service,
  bot: Bot,
  externalThreadId: string,
  chatId: number,
) {
  for (const card of yield* answeredCards(externalThreadId)) {
    const closed = yield* persist(
      telegram,
      bot,
      chatId,
      telegram
        .closeCard(bot.token, chatId, Number(card.externalId), closedText(card))
        .pipe(
          Effect.catchTag("MessageRefused", (refused) =>
            refused.chatGone ? Effect.fail(refused) : Effect.void,
          ),
        ),
    );

    if (Option.isNone(closed)) {
      return false;
    }
    yield* recordEdited(externalThreadId, card.externalId);
  }
  return true;
});

const sendFirst = (
  telegram: typeof Telegram.Service,
  bot: Bot,
  card: Card,
  ...instead: ReadonlyArray<Card>
): Effect.Effect<{ messageId: number; card: Card }, Failure> =>
  telegram.sendCard(bot.token, card).pipe(
    Effect.map((messageId) => ({ messageId, card })),
    Effect.catchTag("MessageRefused", (refused) => {
      const [next, ...rest] = instead;

      return refused.chatGone || next === undefined
        ? Effect.fail(refused)
        : sendFirst(telegram, bot, next, ...rest);
    }),
  );

const sendLinked = (
  telegram: typeof Telegram.Service,
  bot: Bot,
  chatId: number,
  card: Card,
  ...instead: ReadonlyArray<Card>
) => persist(telegram, bot, chatId, sendFirst(telegram, bot, card, ...instead));

const tellOwner = Effect.fn("telegram.tellOwner")(function* (
  telegram: typeof Telegram.Service,
  bot: Bot,
  origin: string,
  group: { readonly externalThreadId: string; readonly chatId: number },
  failed: { readonly eventId: string; readonly name: string | null; readonly why: Why | null },
) {
  const owner = yield* ownerAccount(provider);

  if (Option.isNone(owner)) {
    return;
  }
  const chatId = Number(owner.value);
  const asked = yield* askedBefore(group.externalThreadId, failed.eventId);
  const title = Option.match(asked, { onNone: () => null, onSome: ({ title }) => title });
  const now = yield* Clock.currentTimeMillis;
  const notice = (pageLinked: "button" | "text") =>
    groupFailureNotice(failed.why, chatId, origin, now, title, pageLinked, failed.name);
  const question = failed.name === null ? asked : Option.none();
  const replying = Option.map(question, ({ externalId }) => ({
    ...notice("button"),
    reply_parameters: { chat_id: group.chatId, message_id: Number(externalId) },
  }));

  yield* Option.match(replying, {
    onNone: () => sendLinked(telegram, bot, chatId, notice("button"), notice("text")),
    onSome: (card) => sendLinked(telegram, bot, chatId, card, notice("button"), notice("text")),
  });
});

const sendCard = Effect.fn("telegram.sendCard")(function* (
  telegram: typeof Telegram.Service,
  bot: Bot,
  origin: string,
  threadId: string,
  externalThreadId: string,
  chatId: number,
) {
  for (const card of yield* openCards(threadId)) {
    if (yield* sentFor(card.eventId)) {
      continue;
    }
    const ranOut =
      card.ask.kind === "search" && (yield* Effect.flatMap(Search, ({ ranOut }) => ranOut));
    const asked = { ...card, ranOut };
    const sent = yield* sendLinked(
      telegram,
      bot,
      chatId,
      cardFor(asked, chatId, origin),
      cardFor(asked, chatId, origin, "text"),
    );

    if (Option.isSome(sent)) {
      yield* recordSent({
        externalThreadId,
        externalId: String(sent.value.messageId),
        eventId: card.eventId,
        part: 0,
        payload: JSON.stringify(sent.value.card),
      });
    }
  }
});

const deliver = Effect.fn("telegram.deliver")(function* (
  telegram: typeof Telegram.Service,
  bot: Bot,
  origin: string,
  threadId: string,
) {
  const linked = yield* linkedState(provider, threadId);

  if (Option.isNone(linked)) {
    return;
  }
  const externalThreadId = linked.value.id;
  const chatId = Number(linked.value.externalId);

  if (!(yield* closeCards(telegram, bot, externalThreadId, chatId))) {
    return;
  }
  while (true) {
    const next = yield* nextPart(threadId, bot.connectedAt);

    if (Option.isNone(next)) {
      break;
    }
    if (next.value.kind === "failed" && linked.value.audience === "shared") {
      const { eventId, name, why } = next.value;
      const sent = yield* sendLinked(telegram, bot, chatId, {
        chat_id: chatId,
        text: groupFailedText(name),
        parse_mode: "HTML",
      });

      if (Option.isNone(sent)) {
        return;
      }
      yield* recordSent({
        externalThreadId,
        externalId: String(sent.value.messageId),
        eventId,
        part: 0,
      });
      yield* tellOwner(telegram, bot, origin, { externalThreadId, chatId }, { eventId, name, why });
      continue;
    }
    if (next.value.kind === "failed") {
      const { eventId, name, why } = next.value;
      const now = yield* Clock.currentTimeMillis;
      const notice = (pageLinked: "button" | "text") =>
        name === null
          ? failureNotice(why, chatId, origin, now, pageLinked)
          : runFailureNotice(name, why, chatId, origin, now, pageLinked);
      const sent = yield* sendLinked(telegram, bot, chatId, notice("button"), notice("text"));

      if (Option.isNone(sent)) {
        return;
      }
      yield* recordSent({
        externalThreadId,
        externalId: String(sent.value.messageId),
        eventId,
        part: 0,
      });
      continue;
    }
    const { eventId, index, html, plain } = next.value;
    const sent = yield* persist(
      telegram,
      bot,
      chatId,
      telegram
        .sendMessage(bot.token, chatId, html, true)
        .pipe(
          Effect.catchTag("MessageRefused", (refused) =>
            refused.chatGone
              ? Effect.fail(refused)
              : telegram.sendMessage(bot.token, chatId, plain),
          ),
        ),
    );

    if (Option.isNone(sent)) {
      return;
    }
    yield* recordSent({ externalThreadId, externalId: String(sent.value), eventId, part: index });
  }
  yield* sendCard(telegram, bot, origin, threadId, externalThreadId, chatId);
});

const typing = (telegram: typeof Telegram.Service, bot: Bot, chatId: number) =>
  telegram
    .typing(bot.token, chatId)
    .pipe(Effect.ignore, Effect.repeat(Schedule.spaced(Duration.seconds(4))));

const run = Effect.fn("telegram.delivery")(function* (telegram: typeof Telegram.Service, bot: Bot) {
  const { origin } = yield* Effect.orDie(publicUrl);
  const updates = yield* (yield* Updates).listen("telegram-delivery");
  const typingLoops = yield* FiberMap.make<string>();
  const deliveries = yield* FiberMap.make<string>();
  const mailboxes = new Map<string, Queue.Queue<void>>();

  const mailboxFor = Effect.fnUntraced(function* (threadId: string) {
    const existing = mailboxes.get(threadId);

    if (existing !== undefined) {
      return existing;
    }
    const mailbox = yield* Queue.sliding<void>(1);

    mailboxes.set(threadId, mailbox);
    yield* FiberMap.run(
      deliveries,
      threadId,
      Queue.take(mailbox).pipe(
        Effect.andThen(deliver(telegram, bot, origin, threadId)),
        Effect.catchCause((cause) => Effect.logWarning("Couldn't send replies on Telegram", cause)),
        Effect.forever,
      ),
    );
    return mailbox;
  });

  const changed = Effect.fnUntraced(
    function* (threadId: string) {
      const linked = yield* linkedState(provider, threadId);
      const chat = Option.flatMap(linked, typingChat);

      if (Option.isSome(chat)) {
        yield* FiberMap.run(typingLoops, threadId, typing(telegram, bot, chat.value), {
          onlyIfMissing: true,
        });
      } else {
        yield* FiberMap.remove(typingLoops, threadId);
      }
      if (Option.isSome(linked)) {
        yield* Queue.offer(yield* mailboxFor(threadId), undefined);
      }
    },
    Effect.catchCause((cause) => Effect.logWarning("Couldn't check a thread for Telegram", cause)),
  );

  yield* Effect.forEach(yield* linkedThreads(provider), changed, { discard: true });
  yield* Stream.runForEach(updates, (update) =>
    update.type === "thread-changed" ? changed(update.threadId) : Effect.void,
  );
});

export const Delivery = Layer.effectDiscard(
  Effect.gen(function* () {
    const telegram = yield* Telegram;
    const context = yield* Effect.context<SqlClient.SqlClient | Updates>();

    yield* telegram.changes.pipe(
      Stream.switchMap(() =>
        Stream.fromEffect(
          telegram.bot.pipe(
            Effect.orDie,
            Effect.flatMap(
              Option.match({
                onNone: () => Effect.never,
                onSome: (bot) => (bot.refused ? Effect.never : Effect.scoped(run(telegram, bot))),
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
