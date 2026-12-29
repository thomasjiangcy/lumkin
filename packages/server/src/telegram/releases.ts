import { Clock, Duration, Effect, Option, Queue, Stream } from "effect";

import type { Bot, Telegram } from "#connections/telegram.ts";
import { isOperator } from "#control/members.ts";
import { clearShared, setShared, sharedSetting } from "#control/settings.ts";
import type { Card } from "#external/card.ts";
import { endedReleaseCard, releaseCard, releaseText } from "#external/release-card.ts";
import { linkedState } from "#external/threads.ts";
import { inTheDay } from "#looks/times.ts";
import { privateThread } from "#notifications/place.ts";
import type { ToldRelease } from "#releases/found.ts";
import type { Notice } from "#releases/notices.ts";
import { ReleaseNotices } from "#releases/notices.ts";
import { operatorsNotice } from "#releases/operator.ts";
import { ownersZone } from "#settings.ts";
import { Updates } from "#updates.ts";
import { ownersLanguage, ownersWords } from "#words.ts";
import { editFirst, persist, sendLinked, waysToDraw } from "./sending.ts";

type PairedBot = Bot & { readonly account: string; readonly pairedAt: number };

const isReachedHere = Effect.fnUntraced(function* (chatId: string) {
  const linked = yield* linkedState("telegram", yield* privateThread());

  return Option.exists(linked, ({ externalId }) => externalId === chatId);
});

const redraw = Effect.fnUntraced(function* (
  telegram: typeof Telegram.Service,
  bot: PairedBot,
  told: ToldRelease,
  card: Card,
) {
  const chatId = Number(told.chatId);

  return Option.isSome(
    yield* persist(
      telegram,
      bot,
      chatId,
      editFirst(telegram, bot, Number(told.messageId), ...waysToDraw(chatId, card)),
    ),
  );
});

const keepUp = Effect.fnUntraced(function* (
  telegram: typeof Telegram.Service,
  bot: PairedBot,
  told: ToldRelease,
  notice: Option.Option<Notice>,
) {
  const { running } = yield* ReleaseNotices;
  const words = yield* ownersWords;
  const language = yield* ownersLanguage;

  if (Option.isNone(notice)) {
    const ended = endedReleaseCard(words, told.version, running, told.text);

    if (yield* redraw(telegram, bot, told, ended)) {
      yield* clearShared("release.told");
    }
    return;
  }
  const { version, news, step } = notice.value;
  const text = step === "ready" ? releaseText(words, version, news[language]) : told.text;
  const card = releaseCard(words, { version, step }, running, text);
  const drawn = JSON.stringify(card);

  if (drawn !== told.card && (yield* redraw(telegram, bot, told, card))) {
    yield* setShared("release.told", { ...told, version, text, card: drawn });
  }
});

const tell = Effect.fn("telegram.tellAboutRelease")(function* (
  telegram: typeof Telegram.Service,
  bot: PairedBot,
) {
  const told = Option.filter(yield* sharedSetting("release.told"), ({ at }) => at >= bot.pairedAt);
  const notice = yield* operatorsNotice;

  if (Option.isSome(told)) {
    yield* keepUp(telegram, bot, told.value, notice);
    return Option.none<number>();
  }
  if (
    Option.isNone(notice) ||
    notice.value.step !== "ready" ||
    !(yield* isReachedHere(bot.account))
  ) {
    return Option.none<number>();
  }
  const now = yield* Clock.currentTimeMillis;
  const at = inTheDay(now, yield* ownersZone);

  if (at > now) {
    return Option.some(at);
  }
  const { running } = yield* ReleaseNotices;
  const { version, news } = notice.value;
  const text = releaseText(yield* ownersWords, version, news[yield* ownersLanguage]);
  const chatId = Number(bot.account);
  const card = releaseCard(yield* ownersWords, notice.value, running, text);
  const sent = yield* sendLinked(telegram, bot, chatId, ...waysToDraw(chatId, card));

  if (Option.isSome(sent)) {
    yield* setShared("release.told", {
      version,
      chatId: bot.account,
      messageId: String(sent.value.messageId),
      text,
      card: JSON.stringify(card),
      at: now,
    });
  }
  return Option.none<number>();
});

const wakes = new Set(["release-changed", "settings-changed"]);

export const tellAboutReleases = Effect.fnUntraced(function* (
  telegram: typeof Telegram.Service,
  bot: PairedBot,
) {
  if (!(yield* isOperator)) {
    return;
  }
  const updates = yield* (yield* Updates).listen("telegram-delivery");
  const changes = yield* Queue.sliding<void>(1);

  yield* updates.pipe(
    Stream.filter(({ type }) => wakes.has(type)),
    Stream.runForEach(() => Queue.offer(changes, undefined)),
    Effect.forkScoped,
  );

  while (true) {
    const next = yield* tell(telegram, bot).pipe(
      Effect.catchCause((cause) =>
        Effect.as(
          Effect.logWarning("Couldn't tell the owner about a release on Telegram", cause),
          Option.none<number>(),
        ),
      ),
    );
    const now = yield* Clock.currentTimeMillis;

    yield* Option.match(next, {
      onNone: () => Queue.take(changes),
      onSome: (at) =>
        Effect.raceFirst(Queue.take(changes), Effect.sleep(Duration.millis(Math.max(0, at - now)))),
    });
  }
});
