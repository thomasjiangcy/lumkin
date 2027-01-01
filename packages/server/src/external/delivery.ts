import { Clock, Duration, Effect, FiberMap, Layer, Option, Queue, Stream } from "effect";

import type { DrawnAs } from "@lumkin/api/events.ts";
import type { Why } from "@lumkin/words/failures.ts";
import { CalendarServices } from "#calendar/services.ts";
import { accountOf, accountOwner, groupOwner } from "#control/linked.ts";
import { keepPoll } from "#control/sent-polls.ts";
import { shareFile } from "#control/shared-files.ts";
import { EmailServices } from "#email/services.ts";
import { fileStoreStatus } from "#files/status.ts";
import { previewOf } from "#files/preview.ts";
import { FileStore } from "#files/store.ts";
import { heldIn } from "#held/actions.ts";
import { questionSent } from "#login/new-sign-ins.ts";
import { publicUrl } from "#login/public-url.ts";
import { Member } from "#member/member.ts";
import { onceStarted } from "#member/others.ts";
import { connected } from "#model/models.ts";
import { openCards } from "#thread/asks.ts";
import { localStatus } from "#transcription/local/choosing.ts";
import { Updates } from "#updates.ts";
import { ownersLanguage, ownersWords } from "#words.ts";
import {
  cardFor,
  closedCard,
  failureNotice,
  groupFailedNotice,
  groupFailureNotice,
  payloadFor,
  runFailureNotice,
} from "./cards.ts";
import { asMarkdown, type Card } from "./card.ts";
import {
  type Channel,
  ChannelFailed,
  Channels,
  type Destination,
  type SendPart,
} from "./channel.ts";
import { fileLost, groupsLink, ownersLink } from "./files-sent.ts";
import { drawSetup, postNooksInGroups, postOnceTheyOpen } from "./group-nooks.ts";
import { heldHere } from "./held.ts";
import { sayInPrivate } from "./in-private.ts";
import { isOver, isSettled, letterFor } from "./letters.ts";
import { type Next, nextPart } from "./next.ts";
import { drawRelease, tellAboutReleases } from "./releases.ts";
import { type Paired, type Record, redraw, sendAndRecord } from "./sending.ts";
import { askAboutSignIns } from "./sign-ins.ts";
import {
  answeredCards,
  groupAnswering,
  linkedState,
  linkedThreads,
  questionFor,
  receivedFor,
  recordEdited,
  recordRedrawn,
  recordSent,
  sentFor,
} from "./threads.ts";

type Unsent = Next<SendPart>;
type Failed = Extract<Unsent, { kind: "failed" }>;
type Linked = Option.Option.Value<Effect.Success<ReturnType<typeof linkedState>>>;

const reachable = Effect.fnUntraced(function* (provider: string, threadId: string) {
  const { id } = yield* Member;
  const linked = yield* linkedState(provider, threadId);

  if (Option.isNone(linked)) {
    return linked;
  }
  const { audience, externalId } = linked.value;
  const owner = yield* (audience === "private" ? accountOwner : groupOwner)(provider, externalId);

  return Option.contains(owner, id) ? linked : Option.none();
});

export const isTyping = ({ working, asking }: Pick<Linked, "working" | "asking">) =>
  working && !asking;

const keyFor = (eventId: string, part: number) => `${eventId}/${part}`;

const destinationFor = Effect.fnUntraced(function* (
  { id, externalId }: Pick<Linked, "id" | "externalId">,
  eventId: string,
  part: number,
) {
  const question = yield* questionFor(id, eventId);
  const key = keyFor(eventId, part);

  return Option.match(question, {
    onNone: (): Destination => ({ externalId, key }),
    onSome: (asked): Destination => ({
      externalId,
      key,
      question: { externalId, id: asked.externalId, payload: JSON.parse(asked.payload) },
    }),
  });
});

const sendFile = Effect.fn("external.sendFile")(function* <E, R>(
  channel: Channel,
  to: Destination,
  { file, original }: Extract<Unsent, { kind: "file" }>,
  shared: boolean,
  record: Record<E, R>,
) {
  const store = yield* FileStore;
  const words = yield* ownersWords;
  const { origin } = yield* Effect.orDie(publicUrl);
  const { id: memberId } = yield* Member;
  const link = yield* Effect.cachedWithTTL(
    shared
      ? Effect.map(Effect.orDie(shareFile(memberId, file)), (token) =>
          groupsLink(words, file, origin, token),
        )
      : Effect.succeed(ownersLink(words, file, origin)),
    Duration.hours(1),
  );
  const linking = Effect.provideContext(
    link,
    yield* Effect.context<Effect.Services<typeof link>>(),
  );
  const sending = store.has(file.hash).pipe(
    Effect.mapError(() => new ChannelFailed({ why: "unavailable" })),
    Effect.flatMap((kept) =>
      Option.isNone(kept)
        ? channel.sendCard(to, fileLost(words, file))
        : channel.sendFile(
            to,
            {
              name: file.name ?? "file",
              mediaType: file.mediaType,
              size: file.size,
              contents: store.get(file.hash),
              original,
              preview: Effect.provideService(previewOf(file), FileStore, store),
            },
            linking,
          ),
    ),
  );

  return yield* sendAndRecord(channel, to.externalId, sending, record);
});

const sendReaction = Effect.fn("external.sendReaction")(function* <E, R>(
  channel: Channel,
  { id, externalId }: Linked,
  { eventId, index, to, reaction }: Extract<Unsent, { kind: "reaction" }>,
  record: Record<E, R>,
) {
  const reacting = Option.match(yield* receivedFor(id, to), {
    onNone: () => Effect.void,
    onSome: (received) =>
      Effect.catchIf(
        channel.react({ externalId, ...received }, reaction, keyFor(eventId, index)),
        ({ why }) => why === "refused",
        () => Effect.void,
      ),
  });

  return yield* sendAndRecord(
    channel,
    externalId,
    Effect.as(reacting, `reaction:${eventId}`),
    record,
  );
});

const sendPoll = Effect.fn("external.sendPoll")(function* <E, R>(
  channel: Channel,
  { audience }: Linked,
  to: Destination,
  { poll }: Extract<Unsent, { kind: "poll" }>,
  record: Record<E, R>,
) {
  const { provider } = channel;
  const { externalId } = to;
  const { id: memberId } = yield* Member;
  const written = [poll.question, ...poll.options.map((option) => `• ${option}`)].join("\n");
  const sending = channel.sendPoll(to, poll).pipe(
    Effect.tap(({ externalId: messageId, pollId }) =>
      pollId === undefined
        ? Effect.void
        : Effect.orDie(keepPoll(provider, pollId, { memberId, externalId, audience, messageId })),
    ),
    Effect.map((sent) => sent.externalId),
    Effect.catchIf(
      ({ why }) => why === "refused",
      () => channel.sendCard(to, { text: [written], buttons: [] }),
    ),
  );

  return yield* sendAndRecord(channel, externalId, sending, record);
});

const closeCards = Effect.fn("external.closeCards")(function* (
  channel: Channel,
  { id, externalId }: Linked,
) {
  const words = yield* ownersWords;

  for (const card of yield* answeredCards(id)) {
    const closed = yield* redraw(
      channel,
      externalId,
      card.externalId,
      channel.redrawCard(externalId, card.externalId, closedCard(words, card)),
    );

    if (Option.isNone(closed)) {
      return false;
    }
    yield* recordEdited(id, closed.value);
  }
  return true;
});

const whosePlan = Effect.fn("external.whosePlan")(function* (lentBy: string | null) {
  if (lentBy === null) {
    return Option.some({ words: ownersWords, sayInPrivate });
  }
  const lumkin = yield* onceStarted(lentBy);

  if (Option.isNone(lumkin)) {
    yield* Effect.logWarning("Couldn't tell someone that their plan didn't answer a group");
  }
  return lumkin;
});

const tellWhosePlan = Effect.fn("external.tellWhosePlan")(function* (
  { provider }: Channel,
  group: Linked,
  { eventId, name, why }: Failed,
  their: Option.Option.Value<Effect.Success<ReturnType<typeof whosePlan>>>,
) {
  const { origin } = yield* Effect.orDie(publicUrl);
  const now = yield* Clock.currentTimeMillis;
  const card = groupFailureNotice(yield* their.words, why, origin, now, group.name, name);

  yield* their.sayInPrivate(`plan:${eventId}`, provider, asMarkdown(card), {
    kind: "group-failure",
    eventId,
    group: group.name,
    run: name,
    error: why,
  });
});

const drawGroupFailure = Effect.fnUntraced(function* ({
  error,
  group,
  run,
}: Extract<typeof DrawnAs.Type, { kind: "group-failure" }>) {
  const { origin } = yield* Effect.orDie(publicUrl);
  const now = yield* Clock.currentTimeMillis;

  return groupFailureNotice(yield* ownersWords, error, origin, now, group, run);
});

const sendDrawn = Effect.fn("external.sendDrawn")(function* <E, R>(
  channel: Channel,
  to: Destination,
  { drawnAs, text, part }: Extract<Unsent, { kind: "card" }>,
  whenRefused: Card,
  record: Record<E, R>,
) {
  const { externalId } = to;
  const plain = sendAndRecord(channel, externalId, part(to, whenRefused), record);

  if (drawnAs.kind === "sign-in") {
    const already = yield* questionSent(drawnAs.id, channel.provider);

    if (Option.isNone(already)) {
      return yield* plain;
    }
    yield* record(already.value);
    return already;
  }
  if (drawnAs.kind === "group-failure") {
    const card = yield* drawGroupFailure(drawnAs);
    const group = yield* groupAnswering(channel.provider, drawnAs.eventId);
    const question = Option.isNone(group)
      ? undefined
      : (yield* destinationFor(group.value, drawnAs.eventId, 0)).question;

    return yield* sendAndRecord(
      channel,
      externalId,
      channel.sendCard({ ...to, ...(question === undefined ? {} : { question }) }, card),
      record,
    );
  }
  const drawn = yield* drawnAs.kind === "release"
    ? drawRelease(channel, externalId, drawnAs.version, text)
    : drawSetup(channel, externalId, drawnAs.askedBy ?? null);

  if (Option.isNone(drawn)) {
    return yield* plain;
  }
  const { card, sent } = drawn.value;

  return yield* sendAndRecord(channel, externalId, channel.sendCard(to, card), (sentAs) =>
    Effect.andThen(sent(sentAs), record(sentAs)),
  );
});

const sendCards = Effect.fn("external.sendCards")(function* (
  channel: Channel,
  threadId: string,
  { id: externalThreadId, externalId: to }: Linked,
) {
  const words = yield* ownersWords;
  const { origin } = yield* Effect.orDie(publicUrl);

  for (const card of yield* openCards(threadId)) {
    const local = card.ask.kind === "transcription" ? yield* localStatus : null;
    const files = card.ask.kind === "files" ? yield* fileStoreStatus : null;
    const asked = { ...card, thread: threadId, local, files };
    const shown = cardFor(words, asked, origin);
    const payload = payloadFor(words, asked, shown);
    const before = yield* sentFor(card.eventId);

    if (Option.isNone(before)) {
      const { eventId } = card;

      yield* sendAndRecord(
        channel,
        to,
        channel.sendCard({ externalId: to, key: keyFor(eventId, 0) }, shown),
        (externalId) => recordSent({ externalThreadId, externalId, eventId, part: 0, payload }),
      );
    } else if (before.value.payload !== payload) {
      const { externalId } = before.value;
      const redrawn = yield* redraw(
        channel,
        to,
        externalId,
        channel.redrawCard(to, externalId, shown),
      );

      if (Option.isSome(redrawn)) {
        yield* recordRedrawn(externalThreadId, redrawn.value, payload);
      }
    }
  }
});

const drawLetters = Effect.fn("external.drawLetters")(function* (
  channel: Channel,
  { pairedAt }: Paired,
  threadId: string,
  { id: externalThreadId, externalId: to }: Linked,
) {
  const here = yield* heldHere(externalThreadId, pairedAt);

  if (here.length === 0) {
    return;
  }
  const language = yield* ownersLanguage;
  const all = yield* heldIn(
    threadId,
    here.map(({ id }) => id),
  );
  const emails = yield* Effect.forEach(yield* EmailServices, ({ accounts }) => accounts);
  const calendars = yield* Effect.forEach(
    (yield* CalendarServices).values(),
    ({ accounts }) => accounts,
  );
  const severalAccounts = {
    email: emails.flat().length > 1,
    invitation: calendars.flat().length > 1,
    share: false,
  };

  for (const { id, eventId, turnEnded, shown } of here) {
    const held = all.find((each) => each.id === id);

    if (held === undefined) {
      continue;
    }
    const before = all.find(({ replacedBy }) => replacedBy === id);
    const shownNow = new Map(shown.map(({ part, externalId }) => [part, externalId]));
    const drawings = channel.drawLetter(
      letterFor(language, held, before, severalAccounts[held.action.kind]),
    );

    for (const [index, drawing] of drawings.entries()) {
      const { looks: payload } = drawing;
      const part = drawings.length - 1 - index;
      const sent = shown.find((each) => each.part === part);

      if (sent === undefined && turnEnded && !isOver(held)) {
        const added = yield* sendAndRecord(
          channel,
          to,
          drawing.send({ externalId: to, key: keyFor(eventId, part) }),
          (externalId) => recordSent({ externalThreadId, externalId, eventId, part, payload }),
        );

        if (Option.isNone(added)) {
          return;
        }
      } else if (sent !== undefined && sent.payload !== payload) {
        const redrawn = yield* redraw(
          channel,
          to,
          sent.externalId,
          drawing.redraw(to, sent.externalId),
        );

        if (Option.isNone(redrawn)) {
          return;
        }
        yield* recordRedrawn(externalThreadId, redrawn.value, payload);
        shownNow.set(part, redrawn.value);
      }
    }
    if (isSettled(held)) {
      yield* Effect.forEach(
        shownNow.values(),
        (externalId) => recordEdited(externalThreadId, externalId),
        { discard: true },
      );
    }
  }
});

const failedCard = Effect.fnUntraced(function* (
  shared: boolean,
  name: string | null = null,
  why: Why | null = null,
) {
  const words = yield* ownersWords;
  const { origin } = yield* Effect.orDie(publicUrl);
  const now = yield* Clock.currentTimeMillis;

  return shared
    ? groupFailedNotice(words, name, why)
    : name === null
      ? failureNotice(words, why, origin, now)
      : runFailureNotice(words, name, why, origin, now);
});

const send = Effect.fnUntraced(function* <E, R>(
  channel: Channel,
  linked: Linked,
  next: Unsent,
  record: Record<E, R>,
) {
  const shared = linked.audience === "shared";
  const { externalId } = linked;
  const to = shared
    ? yield* destinationFor(linked, next.eventId, next.index)
    : { externalId, key: keyFor(next.eventId, next.index) };

  switch (next.kind) {
    case "failed": {
      const card = yield* failedCard(shared, next.name, next.why);

      return yield* sendAndRecord(channel, externalId, channel.sendCard(to, card), record);
    }
    case "card":
      return yield* sendDrawn(channel, to, next, yield* failedCard(shared), record);
    case "reaction":
      return yield* sendReaction(channel, linked, next, record);
    case "poll":
      return yield* sendPoll(channel, linked, to, next, record);
    case "file":
      return yield* sendFile(channel, to, next, shared, record);
    case "reply":
      return yield* sendAndRecord(
        channel,
        externalId,
        next.part(to, yield* failedCard(shared)),
        record,
      );
  }
});

const deliver = Effect.fn("external.deliver")(function* (
  channel: Channel,
  paired: Paired,
  threadId: string,
) {
  const found = yield* reachable(channel.provider, threadId);

  if (Option.isNone(found)) {
    return;
  }
  const linked = found.value;

  if (!(yield* closeCards(channel, linked))) {
    return;
  }
  while (true) {
    const next = yield* nextPart(channel, threadId, paired.pairedAt);

    if (Option.isNone(next)) {
      break;
    }
    const { eventId, index } = next.value;
    const failed =
      next.value.kind === "failed" && linked.audience === "shared" ? next.value : undefined;
    const their = failed === undefined ? Option.none() : yield* whosePlan(failed.lentBy);
    const sent = yield* send(
      channel,
      linked,
      next.value,
      Effect.fnUntraced(function* (externalId: string) {
        if (failed !== undefined && Option.isSome(their)) {
          yield* tellWhosePlan(channel, linked, failed, their.value);
        }
        if (next.value.kind === "reply" && linked.audience === "shared") {
          yield* postOnceTheyOpen(channel, linked.externalId, next.value.nooks);
        }
        yield* recordSent({ externalThreadId: linked.id, externalId, eventId, part: index });
      }),
    );

    if (Option.isNone(sent)) {
      return;
    }
  }
  yield* sendCards(channel, threadId, linked);
  yield* drawLetters(channel, paired, threadId, linked);
});

const run = Effect.fn("external.delivery")(function* (channel: Channel, paired: Paired) {
  const { provider, name } = channel;
  const updates = yield* (yield* Updates).listen(`${provider}-delivery`);
  const typing = yield* FiberMap.make<string>();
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
        Effect.andThen(deliver(channel, paired, threadId)),
        Effect.catchCause((cause) => Effect.logWarning(`Couldn't send replies on ${name}`, cause)),
        Effect.forever,
      ),
    );
    return mailbox;
  });

  const changed = Effect.fnUntraced(
    function* (threadId: string) {
      const linked = yield* reachable(provider, threadId);

      if (Option.isSome(linked) && isTyping(linked.value) && (yield* connected)) {
        yield* FiberMap.run(typing, threadId, channel.showTyping(linked.value.externalId), {
          onlyIfMissing: true,
        });
      } else {
        yield* FiberMap.remove(typing, threadId);
      }
      if (Option.isSome(linked)) {
        yield* Queue.offer(yield* mailboxFor(threadId), undefined);
      }
    },
    Effect.catchCause((cause) => Effect.logWarning(`Couldn't check a thread for ${name}`, cause)),
  );

  const signInUpdates = yield* (yield* Updates).listen(`${provider}-delivery`);

  yield* signInUpdates.pipe(
    Stream.filter(({ type }) => type === "sign-ins-changed"),
    Stream.map(() => undefined),
    Stream.merge(Stream.make(undefined)),
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
    Stream.runForEach(() =>
      askAboutSignIns(channel, paired).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning(`Couldn't ask about a sign-in on ${name}`, cause),
        ),
      ),
    ),
    Effect.forkScoped,
  );
  yield* Effect.forkScoped(tellAboutReleases(channel, paired));
  yield* Effect.forkScoped(postNooksInGroups(channel, paired));
  yield* Effect.forEach(yield* linkedThreads(provider), changed, { discard: true });
  yield* Stream.runForEach(updates, (update) =>
    update.type === "thread-changed" ? changed(update.threadId) : Effect.void,
  );
});

type To = Option.Option<readonly [Channel, Paired]>;

const isSame = (a: To, b: To) =>
  Option.isNone(a) || Option.isNone(b)
    ? Option.isNone(a) && Option.isNone(b)
    : a.value[0] === b.value[0] &&
      a.value[1].account === b.value[1].account &&
      a.value[1].pairedAt === b.value[1].pairedAt;

const pairedTo = Effect.fnUntraced(function* (connected: Option.Option<Channel>) {
  if (Option.isNone(connected)) {
    return Option.none();
  }
  const { id } = yield* Member;
  const account = yield* Effect.orDie(accountOf(connected.value.provider, id));

  return Option.map(account, (paired) => [connected.value, paired] as const);
});

export const Delivery = Layer.effectDiscard(
  Effect.gen(function* () {
    const { listen } = yield* Updates;

    for (const connection of yield* Channels) {
      const updates = yield* listen("delivery");
      const repaired = updates.pipe(
        Stream.filter(({ type }) => type === "connections-changed"),
        Stream.map(() => undefined),
        Stream.merge(Stream.make(undefined)),
      );

      yield* connection.pipe(
        Stream.switchMap((connected) => Stream.mapEffect(repaired, () => pairedTo(connected))),
        Stream.changesWith(isSame),
        Stream.switchMap((to) =>
          Stream.fromEffect(Option.isNone(to) ? Effect.never : Effect.scoped(run(...to.value))),
        ),
        Stream.runDrain,
        Effect.forkScoped,
      );
    }
  }),
);
