import { Clock, Duration, Effect, Option, Queue, Stream } from "effect";

import { isOperator } from "#control/members.ts";
import { clearShared, setShared, sharedSetting } from "#control/settings.ts";
import { inTheDay } from "#looks/times.ts";
import { privateThread } from "#notifications/place.ts";
import type { ToldRelease } from "#releases/found.ts";
import type { Notice } from "#releases/notices.ts";
import { ReleaseNotices } from "#releases/notices.ts";
import { operatorsNotice } from "#releases/operator.ts";
import { ownersZone } from "#settings.ts";
import { Updates } from "#updates.ts";
import { ownersLanguage, ownersWords } from "#words.ts";
import type { Card } from "./card.ts";
import type { Channel } from "./channel.ts";
import { endedReleaseCard, releaseCard, releaseText } from "./release-card.ts";
import { type Paired, persist } from "./sending.ts";
import { linkedState } from "./threads.ts";

const isReachedHere = Effect.fnUntraced(function* ({ provider }: Channel, account: string) {
  const linked = yield* linkedState(provider, yield* privateThread());

  return Option.exists(linked, ({ externalId }) => externalId === account);
});

const redraw = (channel: Channel, { externalId, messageId }: ToldRelease, card: Card) =>
  Effect.map(
    persist(channel, externalId, channel.editCard(externalId, messageId, card)),
    Option.isSome,
  );

const keepUp = Effect.fnUntraced(function* (
  channel: Channel,
  told: ToldRelease,
  notice: Option.Option<Notice>,
) {
  const { running } = yield* ReleaseNotices;
  const words = yield* ownersWords;
  const language = yield* ownersLanguage;

  if (Option.isNone(notice)) {
    const ended = endedReleaseCard(words, told.version, running, told.text);

    if (yield* redraw(channel, told, ended)) {
      yield* clearShared("release.told");
    }
    return;
  }
  const { version, news, step } = notice.value;
  const text = step === "ready" ? releaseText(words, version, news[language]) : told.text;
  const card = releaseCard(words, { version, step }, running, text);
  const drawn = JSON.stringify(card);

  if (drawn !== told.card && (yield* redraw(channel, told, card))) {
    yield* setShared("release.told", { ...told, version, text, card: drawn });
  }
});

const tell = Effect.fn("external.tellAboutRelease")(function* (
  channel: Channel,
  { account, pairedAt }: Paired,
) {
  const told = Option.filter(
    yield* sharedSetting("release.told"),
    ({ provider, at }) => provider === channel.provider && at >= pairedAt,
  );
  const notice = yield* operatorsNotice;

  if (Option.isSome(told)) {
    yield* keepUp(channel, told.value, notice);
    return Option.none<number>();
  }
  if (
    Option.isNone(notice) ||
    notice.value.step !== "ready" ||
    !(yield* isReachedHere(channel, account))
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
  const card = releaseCard(yield* ownersWords, notice.value, running, text);
  const sent = yield* persist(channel, account, channel.sendCard({ externalId: account }, card));

  if (Option.isSome(sent)) {
    yield* setShared("release.told", {
      version,
      provider: channel.provider,
      externalId: account,
      messageId: sent.value,
      text,
      card: JSON.stringify(card),
      at: now,
    });
  }
  return Option.none<number>();
});

const wakes = new Set(["release-changed", "settings-changed"]);

export const tellAboutReleases = Effect.fnUntraced(function* (channel: Channel, paired: Paired) {
  if (!(yield* isOperator)) {
    return;
  }
  const updates = yield* (yield* Updates).listen(`${channel.provider}-delivery`);
  const changes = yield* Queue.sliding<void>(1);

  yield* updates.pipe(
    Stream.filter(({ type }) => wakes.has(type)),
    Stream.runForEach(() => Queue.offer(changes, undefined)),
    Effect.forkScoped,
  );

  while (true) {
    const next = yield* tell(channel, paired).pipe(
      Effect.catchCause((cause) =>
        Effect.as(
          Effect.logWarning(`Couldn't tell the owner about a release on ${channel.name}`, cause),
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
