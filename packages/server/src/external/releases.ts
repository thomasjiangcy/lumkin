import { Clock, Duration, Effect, Option, Queue, Stream } from "effect";

import { isOperator } from "#control/members.ts";
import { clearShared, setShared, sharedSetting } from "#control/settings.ts";
import { inTheDay } from "#looks/times.ts";
import { privateThread } from "#notifications/place.ts";
import type { ToldRelease } from "#releases/found.ts";
import type { Notice } from "#releases/notices.ts";
import { ReleaseNotices } from "#releases/notices.ts";
import { operatorsNotice } from "#releases/operator.ts";
import { isNewer } from "#releases/releases.ts";
import { ownersZone } from "#settings.ts";
import { noteOnce, sayOnce } from "#thread/own-messages.ts";
import { Updates } from "#updates.ts";
import { ownersLanguage, ownersWords } from "#words.ts";
import type { Card } from "./card.ts";
import type { Channel } from "./channel.ts";
import { endedReleaseCard, releaseCard, releaseText } from "./release-card.ts";
import { type Paired, redraw } from "./sending.ts";
import { linkedState, threadFor } from "./threads.ts";

const isReachedHere = Effect.fnUntraced(function* ({ provider }: Channel, account: string) {
  const linked = yield* linkedState(provider, yield* privateThread());

  return Option.exists(linked, ({ externalId }) => externalId === account);
});

const drawAgain = (channel: Channel, { externalId, messageId }: ToldRelease, card: Card) =>
  redraw(channel, externalId, messageId, channel.redrawCard(externalId, messageId, card));

const note = Effect.fnUntraced(function* (
  { provider }: Channel,
  { externalId, version, at }: ToldRelease,
  what: string,
  result: string,
) {
  const { threadId } = yield* threadFor(provider, externalId, "private");

  yield* noteOnce(`release:${version}:${at}:${what}`, threadId, version, result);
});

const endedNote = (version: string, running: string) =>
  isNewer(version, running)
    ? `They don't want to update to ${version} now.`
    : `Lumkin was updated to ${running}.`;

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

    if (Option.isSome(yield* drawAgain(channel, told, ended))) {
      yield* note(channel, told, "ended", endedNote(told.version, running));
      yield* clearShared("release.told");
    }
    return;
  }
  const { version, news, step } = notice.value;
  const text = step === "ready" ? releaseText(words, version, news[language]) : told.text;
  const card = releaseCard(words, { version, step }, running, text);
  const drawn = JSON.stringify(card);

  if (drawn === told.card) {
    return;
  }
  const redrawn = yield* drawAgain(channel, told, card);

  if (Option.isSome(redrawn)) {
    if (version !== told.version) {
      yield* note(channel, told, `now:${version}`, `The card offers ${version} now.\n\n${text}`);
    }
    yield* setShared("release.told", {
      ...told,
      version,
      text,
      card: drawn,
      messageId: redrawn.value,
    });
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
  const { version, news } = notice.value;
  const text = releaseText(yield* ownersWords, version, news[yield* ownersLanguage]);

  yield* sayOnce(`release:${version}:${account}:${pairedAt}`, yield* privateThread(), text, {
    kind: "release",
    version,
  });
  return Option.none<number>();
});

export const drawRelease = Effect.fn("external.drawRelease")(function* (
  { provider }: Channel,
  externalId: string,
  version: string,
  text: string,
) {
  const { running } = yield* ReleaseNotices;
  const words = yield* ownersWords;
  const notice = Option.filter(yield* operatorsNotice, (notice) => notice.version === version);

  return Option.map(notice, (notice) => {
    const card = releaseCard(words, notice, running, text);

    return {
      card,
      sent: Effect.fnUntraced(function* (messageId: string) {
        yield* setShared("release.told", {
          version,
          provider,
          externalId,
          messageId,
          text,
          card: JSON.stringify(card),
          at: yield* Clock.currentTimeMillis,
        });
      }),
    };
  });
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
