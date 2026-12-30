import { Effect, Option, Scope, Semaphore } from "effect";

import { isForLumkin, type Said } from "./ambient.ts";
import { type Channel, type Message, readSaved } from "./channel.ts";
import { readGroupSettings } from "./group-settings.ts";
import { type Overheard, passOn } from "./messages.ts";
import { said } from "./said.ts";
import { withNames } from "./tags.ts";
import { recentMessages, wasPassed } from "./threads.ts";

const oneSitting = 5000;
const shownBefore = 10;
const mostInOneSitting = 10;

type Recent = {
  readonly seq: number;
  readonly at: number;
  readonly said: string | null;
  readonly message: Message | null;
};

const recent = Effect.fnUntraced(function* (channel: Channel, externalThreadId: string) {
  const found = yield* recentMessages(externalThreadId, shownBefore + mostInOneSitting);
  const messages = found.flatMap(({ received, ...rest }): ReadonlyArray<Recent> =>
    received === null
      ? [{ ...rest, message: null }]
      : Option.toArray(
          Option.map(readSaved(channel, received), (message) => ({ ...rest, message })),
        ),
  );
  const named = yield* withNames(
    channel,
    externalThreadId,
    messages.flatMap(({ message }) => message ?? []),
  );
  const byId = new Map(named.map((message) => [message.id, message]));

  return messages.map(({ message, ...rest }) => ({
    ...rest,
    message: message && (byId.get(message.id) ?? message),
  }));
});

const inOneSitting = (messages: ReadonlyArray<Recent>, index: number) => {
  const continues = (earlier: Recent | undefined, later: Recent | undefined) =>
    earlier?.message?.from !== undefined &&
    later !== undefined &&
    earlier.message.from.id === later.message?.from?.id &&
    later.at - earlier.at <= oneSitting;
  let first = index;
  let last = index;

  while (continues(messages[first - 1], messages[first])) {
    first -= 1;
  }
  while (continues(messages[last], messages[last + 1])) {
    last += 1;
  }
  return { first, last };
};

const nameOf = ({ from }: Message) => (from?.is === "lumkin" ? "Lumkin" : from?.name);

const saidIn = ({ message, said: spoken }: Recent): Said => {
  if (message === null) {
    return { from: "Lumkin", text: spoken ?? "[sent something]" };
  }
  const { from, repliesTo, forwardedFrom } = message;
  const replyingTo =
    repliesTo !== undefined && "message" in repliesTo ? nameOf(repliesTo.message) : undefined;

  return {
    from: from?.name ?? "Someone",
    ...(replyingTo === undefined ? {} : { replying_to: replyingTo }),
    text: forwardedFrom === undefined ? said(message) : `[forwarded] ${said(message)}`,
  };
};

const answerIfForLumkin = Effect.fn("external.answerIfForLumkin")(function* (
  { channel, group, messageId }: Overheard,
  decidedUpTo: number,
) {
  if (!(yield* readGroupSettings(group.id))["group.ambient_mode"]) {
    return decidedUpTo;
  }
  const messages = yield* recent(channel, group.id);
  const index = messages.findIndex(({ message }) => message?.id === messageId);
  const heard = messages[index];

  if (heard === undefined || heard.seq <= decidedUpTo || (yield* wasPassed(group.id, messageId))) {
    return decidedUpTo;
  }
  const { first, last } = inOneSitting(messages, index);
  const newest = messages.slice(first, last + 1);
  const latest = newest.at(-1) ?? heard;
  const forLumkin = yield* isForLumkin(
    group.id,
    messages.slice(Math.max(0, first - shownBefore), first).map(saidIn),
    newest.map(saidIn),
  );

  if (forLumkin && latest.message !== null) {
    yield* passOn(channel, group, latest.message, { seq: latest.seq });
  }
  return latest.seq;
});

export const answersUntagged = Effect.gen(function* () {
  const scope = yield* Scope.Scope;
  const groups = new Map<
    string,
    { readonly oneAtATime: Semaphore.Semaphore; decidedUpTo: number }
  >();

  return Effect.fn("external.overheard")(function* (heard: Overheard) {
    const group = groups.get(heard.group.id) ?? {
      oneAtATime: Semaphore.makeUnsafe(1),
      decidedUpTo: 0,
    };
    groups.set(heard.group.id, group);

    yield* Effect.suspend(() => answerIfForLumkin(heard, group.decidedUpTo)).pipe(
      Effect.tap((decidedUpTo) =>
        Effect.sync(() => {
          group.decidedUpTo = decidedUpTo;
        }),
      ),
      (deciding) => group.oneAtATime.withPermit(deciding),
      Effect.catchCause((cause) =>
        Effect.logWarning("Couldn't decide whether to answer in a group", cause),
      ),
      Effect.forkIn(scope),
    );
  });
});
