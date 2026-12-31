import { Clock, Duration, Effect, Option, Queue, Stream } from "effect";

import type { Words } from "@lumkin/words/en.ts";
import { isOperator } from "#control/members.ts";
import { clearShared, setShared, sharedSetting } from "#control/settings.ts";
import { publicUrl } from "#login/public-url.ts";
import { Member } from "#member/member.ts";
import { NookChanges, tellNookChanged } from "#nooks/changes.ts";
import {
  type AskedSetup,
  recordPosted,
  recordUnposted,
  type Unposted,
  unpostedNooks,
} from "#nooks/groups.ts";
import { hasOffered } from "#offers/made.ts";
import { sayOnce } from "#thread/own-messages.ts";
import { ownersWords } from "#words.ts";
import { asMarkdown } from "./card.ts";
import type { Channel, NookSetup } from "./channel.ts";
import { escaped } from "./markdown.ts";
import { type Paired, redraw } from "./sending.ts";
import { groupsHere, threadFor } from "./threads.ts";

const looksEvery = Duration.seconds(15);

const share = Effect.fn("external.shareNook")(function* (
  { provider }: Channel,
  nook: Unposted,
  words: Words,
  origin: string,
) {
  const { nookId, name, externalId, sharedAt } = nook;
  const { threadId } = yield* threadFor(provider, externalId, "shared");
  const said = escaped(words.groupNooksShared({ name }));
  const opens = `[${escaped(words.nooksOpen({ name }))}](${origin}/nooks/${nookId})`;

  yield* sayOnce(
    `nook-shared:${nookId}:${provider}:${externalId}:${sharedAt}`,
    threadId,
    `${said}\n\n${opens}`,
  );
  yield* recordPosted(provider, nook);
});

const postAll = Effect.fnUntraced(function* (
  channel: Channel,
  unposted: ReadonlyArray<Unposted>,
  words: Words,
  origin: string,
) {
  const groups = yield* groupsHere();
  const posted: Array<string> = [];

  for (const nook of unposted) {
    const group = groups.find(
      ({ provider, externalId }) => provider === channel.provider && externalId === nook.externalId,
    );

    if (group !== undefined) {
      yield* share(channel, nook, words, origin);
      posted.push(words.groupNooksPosted({ name: nook.name, group: group.name }));
    }
  }
  return posted;
});

const askForSetup = Effect.fn("external.askForNookSetup")(function* (
  { provider }: Channel,
  { steps }: NookSetup,
  { nookId, externalId, sharedAt }: Unposted,
  account: string,
  askedBy: string | null,
  words: Words,
  origin: string,
) {
  const { threadId } = yield* threadFor(provider, account, "private");

  yield* sayOnce(
    `nook-setup:${nookId}:${provider}:${externalId}:${sharedAt}`,
    threadId,
    asMarkdown(steps(words, origin, askedBy)),
    { kind: "nook-setup", ...(askedBy === null ? {} : { askedBy }) },
  );
});

export const drawSetup = Effect.fn("external.drawNookSetup")(function* (
  { provider, nookSetup }: Channel,
  externalId: string,
  askedBy: string | null,
) {
  const { origin } = yield* Effect.orDie(publicUrl);
  const words = yield* ownersWords;

  return Option.map(Option.fromUndefinedOr(nookSetup), ({ steps }) => ({
    card: steps(words, origin, askedBy),
    sent: Effect.fnUntraced(function* (messageId: string) {
      const at = yield* Clock.currentTimeMillis;

      yield* setShared("nooks.asked", { provider, externalId, messageId, at });
    }),
  }));
});

const sayDone = Effect.fn("external.sayNookSetupDone")(function* (
  channel: Channel,
  { done }: NookSetup,
  { externalId, messageId, at }: AskedSetup,
  posted: ReadonlyArray<string>,
  words: Words,
) {
  const { threadId } = yield* threadFor(channel.provider, externalId, "private");

  yield* redraw(
    channel,
    externalId,
    messageId,
    channel.redrawCard(externalId, messageId, done(words)),
  );
  yield* sayOnce(
    `nook-setup-done:${messageId}:${at}`,
    threadId,
    escaped([words.groupNooksWorked, ...posted].join(" ")),
  );
  yield* clearShared("nooks.asked");
});

const look = Effect.fn("external.lookAtGroupNooks")(function* (
  channel: Channel,
  { account, pairedAt }: Paired,
) {
  const { provider, nookSetup: setup } = channel;
  const { id } = yield* Member;
  const operator = yield* isOperator;
  const unposted = yield* unpostedNooks(provider);
  const mine = unposted.filter(({ ownerId }) => ownerId === id);
  const asked = operator
    ? Option.filter(
        yield* sharedSetting("nooks.asked"),
        (asked) => asked.provider === provider && asked.at >= pairedAt,
      )
    : Option.none();
  const [first] = mine.length > 0 || !operator ? mine : unposted;

  if (first === undefined && Option.isNone(asked)) {
    return "nothing";
  }
  const { origin } = yield* publicUrl;
  const words = yield* ownersWords;

  if (setup === undefined || (yield* setup.isDone(origin))) {
    const posted = yield* postAll(channel, mine, words, origin);

    if (setup !== undefined && Option.isSome(asked)) {
      yield* sayDone(channel, setup, asked.value, posted, words);
    }
    return "nothing";
  }
  if (first === undefined) {
    yield* clearShared("nooks.asked");
    return "nothing";
  }
  if (operator && Option.isNone(asked)) {
    const askedBy = first.ownerId === id ? null : first.owner;

    yield* askForSetup(channel, setup, first, account, askedBy, words, origin);
  }
  return "waiting";
});

export const postOnceTheyOpen = Effect.fn("external.postOnceTheyOpen")(
  function* (
    { provider, nookSetup }: Channel,
    externalId: string,
    nooks: ReadonlyArray<{ readonly id: string }>,
  ) {
    if (nooks.length === 0 || nookSetup === undefined || (yield* hasOffered("group_nooks"))) {
      return;
    }
    const { origin } = yield* publicUrl;

    if (yield* nookSetup.isDone(origin)) {
      return;
    }
    const ids = nooks.map(({ id }) => id);

    yield* recordUnposted({ provider, externalId }, ids);
    yield* Effect.forEach(ids, tellNookChanged, { discard: true });
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Couldn't check whether a nook opens in a group", cause),
  ),
);

export const postNooksInGroups = Effect.fnUntraced(function* (channel: Channel, paired: Paired) {
  const changes = yield* (yield* NookChanges).listen;
  const changed = yield* Queue.sliding<void>(1);

  yield* changes.pipe(
    Stream.runForEach(() => Queue.offer(changed, undefined)),
    Effect.forkScoped,
  );

  while (true) {
    const now = yield* look(channel, paired).pipe(
      Effect.catchCause((cause) =>
        Effect.as(
          Effect.logWarning(`Couldn't post a nook in a group on ${channel.name}`, cause),
          "waiting" as const,
        ),
      ),
    );

    yield* now === "nothing"
      ? Queue.take(changed)
      : Effect.raceFirst(Queue.take(changed), Effect.sleep(looksEvery));
  }
});
