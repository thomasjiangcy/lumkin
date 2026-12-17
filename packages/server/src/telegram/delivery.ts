import { Duration, Effect, FiberMap, Layer, Option, Queue, Schedule, Stream } from "effect";
import type { SqlClient } from "effect/sql";

import { type Bot, Telegram } from "#connections/telegram.ts";
import {
  linkedState,
  linkedThreads,
  recordSent,
  setBlocked,
  unsentReplies,
} from "#external/threads.ts";
import { Updates } from "#updates.ts";
import { parts } from "./format.ts";

const provider = "telegram";

const backoff = Schedule.min([
  Schedule.exponential(Duration.seconds(1), 2),
  Schedule.spaced(Duration.minutes(5)),
]);

export const nextPart = Effect.fn("telegram.nextPart")(function* (threadId: number) {
  const linked = yield* linkedState(provider, threadId);

  if (Option.isNone(linked)) {
    return Option.none();
  }
  const { id, externalId } = linked.value;

  for (const { eventId, text, sent } of yield* unsentReplies(id)) {
    const part = parts(text)[sent];

    if (part !== undefined) {
      return Option.some({
        externalThreadId: id,
        chatId: Number(externalId),
        eventId,
        index: sent,
        ...part,
      });
    }
  }
  return Option.none();
});

type Linked = Option.Option.Value<Effect.Success<ReturnType<typeof linkedState>>>;

const typingChat = ({ externalId, working, asking }: Linked) =>
  working && !asking ? Option.some(Number(externalId)) : Option.none();

export const typingIn = Effect.fn("telegram.typingIn")(function* (threadId: number) {
  return Option.flatMap(yield* linkedState(provider, threadId), typingChat);
});

const deliver = Effect.fn("telegram.deliver")(function* (
  telegram: typeof Telegram.Service,
  bot: Bot,
  threadId: number,
) {
  while (true) {
    const next = yield* nextPart(threadId);

    if (Option.isNone(next)) {
      return;
    }
    const { externalThreadId, chatId, eventId, index, html, plain } = next.value;
    const sent = yield* telegram.sendMessage(bot.token, chatId, html, true).pipe(
      Effect.catchTag("MessageRefused", (refused) =>
        refused.chatGone ? Effect.fail(refused) : telegram.sendMessage(bot.token, chatId, plain),
      ),
      Effect.tapError((error) =>
        error._tag === "TelegramUnavailable" || (error._tag === "MessageRefused" && !error.chatGone)
          ? Effect.andThen(
              Effect.logWarning("Couldn't send a reply on Telegram, so Lumkin will try again"),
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
        TokenRefused: () => Effect.succeedNone,
        TelegramUnavailable: () => Effect.succeedNone,
        MessageRefused: () =>
          Effect.as(
            Effect.andThen(
              Effect.logWarning(
                "The bot can't message this chat anymore, so Lumkin stopped sending replies there",
              ),
              setBlocked(provider, String(chatId), true),
            ),
            Option.none<number>(),
          ),
      }),
    );

    if (Option.isNone(sent)) {
      return;
    }
    yield* recordSent({ externalThreadId, externalId: String(sent.value), eventId, part: index });
  }
});

const typing = (telegram: typeof Telegram.Service, bot: Bot, chatId: number) =>
  telegram
    .typing(bot.token, chatId)
    .pipe(Effect.ignore, Effect.repeat(Schedule.spaced(Duration.seconds(4))));

const run = Effect.fn("telegram.delivery")(function* (telegram: typeof Telegram.Service, bot: Bot) {
  const updates = yield* (yield* Updates).listen("telegram-delivery");
  const typingLoops = yield* FiberMap.make<number>();
  const deliveries = yield* FiberMap.make<number>();
  const mailboxes = new Map<number, Queue.Queue<void>>();

  const mailboxFor = Effect.fnUntraced(function* (threadId: number) {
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
        Effect.andThen(deliver(telegram, bot, threadId)),
        Effect.catchCause((cause) => Effect.logWarning("Couldn't send replies on Telegram", cause)),
        Effect.forever,
      ),
    );
    return mailbox;
  });

  const changed = Effect.fnUntraced(
    function* (threadId: number) {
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
                onSome: (bot) => Effect.scoped(run(telegram, bot)),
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
