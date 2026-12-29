import { Clock, Duration, Effect, Option, Queue, Stream } from "effect";

import type { Words } from "@lumkin/words/en.ts";
import { isOperator } from "#control/members.ts";
import { clearShared, setShared, sharedSetting } from "#control/settings.ts";
import { publicUrl } from "#login/public-url.ts";
import { Member } from "#member/member.ts";
import { NookChanges } from "#nooks/changes.ts";
import { type AskedSetup, recordPosted, type Unposted, unpostedNooks } from "#nooks/groups.ts";
import { ownersWords } from "#words.ts";
import { saying } from "./card.ts";
import type { Channel, NookSetup } from "./channel.ts";
import { escaped } from "./markdown.ts";
import { type Paired, persist } from "./sending.ts";
import { groupsHere } from "./threads.ts";

const looksEvery = Duration.seconds(15);

const post = Effect.fn("external.postNook")(function* (
  channel: Channel,
  nook: Unposted,
  words: Words,
  origin: string,
) {
  const { nookId, name, externalId } = nook;
  const url = `${origin}/nooks/${nookId}`;
  const opens = words.nooksOpen({ name });
  const said = words.groupNooksShared({ name });
  const parts = channel.parts(`${escaped(said)}\n\n[${escaped(opens)}](${url})`, {
    previews: false,
    silent: false,
    nooks: [{ name, opens, url }],
  });

  for (const send of parts) {
    const sent = yield* persist(
      channel,
      externalId,
      send({ externalId }, saying(`${said}\n\n${url}`)),
    );

    if (Option.isNone(sent)) {
      return false;
    }
  }
  yield* recordPosted(channel.provider, nook);
  return true;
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

    if (group !== undefined && (yield* post(channel, nook, words, origin))) {
      posted.push(words.groupNooksPosted({ name: nook.name, group: group.name }));
    }
  }
  return posted;
});

const askForSetup = Effect.fn("external.askForNookSetup")(function* (
  channel: Channel,
  { steps }: NookSetup,
  account: string,
  askedBy: string | null,
  words: Words,
  origin: string,
) {
  const card = steps(words, origin, askedBy);
  const sent = yield* persist(channel, account, channel.sendCard({ externalId: account }, card));

  if (Option.isSome(sent)) {
    yield* setShared("nooks.asked", {
      provider: channel.provider,
      externalId: account,
      messageId: sent.value,
      at: yield* Clock.currentTimeMillis,
    });
  }
});

const sayDone = Effect.fn("external.sayNookSetupDone")(function* (
  channel: Channel,
  { done }: NookSetup,
  { externalId, messageId }: AskedSetup,
  posted: ReadonlyArray<string>,
  words: Words,
) {
  yield* persist(channel, externalId, channel.editCard(externalId, messageId, done(words)));
  yield* persist(
    channel,
    externalId,
    channel.sendCard({ externalId }, saying([words.groupNooksWorked, ...posted].join(" "))),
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

    yield* askForSetup(channel, setup, account, askedBy, words, origin);
  }
  return "waiting";
});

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
