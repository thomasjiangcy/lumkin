import { Effect, Option, Schema, Scope, Semaphore } from "effect";

import { isForLumkin, type Said } from "#external/ambient.ts";
import { readGroupSettings } from "#external/group-settings.ts";
import { recentMessages, wasPassed } from "#external/threads.ts";
import { said } from "./described.ts";
import { forwardedFrom, type Overheard, passOn } from "./messages.ts";
import { isLumkin, repliedTo, Saved, written } from "./written.ts";

const oneSitting = 5000;
const shownBefore = 10;
const mostInOneSitting = 10;

const recent = Effect.fnUntraced(function* (externalThreadId: string) {
  const messages = yield* recentMessages(externalThreadId, shownBefore + mostInOneSitting);

  return yield* Effect.forEach(messages, ({ received, said, at, seq }) =>
    Effect.map(
      received === null ? Effect.succeed(null) : Effect.orDie(Schema.decodeEffect(Saved)(received)),
      (payload) => ({ seq, at, said, payload }),
    ),
  );
});

type Recent = Effect.Success<ReturnType<typeof recent>>[number];

const senderOf = ({ payload }: Recent) =>
  Option.getOrUndefined(Option.flatMapNullishOr(written(payload), ({ from }) => from));

const inOneSitting = (messages: ReadonlyArray<Recent>, index: number) => {
  const continues = (earlier: Recent | undefined, later: Recent | undefined) =>
    earlier !== undefined &&
    later !== undefined &&
    senderOf(earlier) !== undefined &&
    senderOf(earlier)?.id === senderOf(later)?.id &&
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

const saidIn = (username: string, message: Recent): Said => {
  const { payload } = message;

  if (payload === null) {
    return { from: "Lumkin", text: message.said ?? "[sent something]" };
  }
  const replied = Option.flatMap(written(payload), repliedTo);
  const text = typeof payload.text === "string" ? payload.text : said(payload);

  return {
    from: senderOf(message)?.first_name ?? "Someone",
    ...(Option.isSome(replied) && replied.value.from !== undefined
      ? {
          replying_to: isLumkin(username, replied.value) ? "Lumkin" : replied.value.from.first_name,
        }
      : {}),
    text: forwardedFrom(payload) === undefined ? text : `[forwarded] ${text}`,
  };
};

const answerIfForLumkin = Effect.fn("telegram.answerIfForLumkin")(function* (
  { username, group, chat, messageId }: Overheard,
  decidedUpTo: number,
) {
  if (!(yield* readGroupSettings(group.id))["group.ambient_mode"]) {
    return decidedUpTo;
  }
  const messages = yield* recent(group.id);
  const index = messages.findIndex(({ payload }) => payload?.message_id === messageId);
  const heard = messages[index];

  if (
    heard === undefined ||
    heard.seq <= decidedUpTo ||
    (yield* wasPassed(group.id, String(messageId)))
  ) {
    return decidedUpTo;
  }
  const { first, last } = inOneSitting(messages, index);
  const newest = messages.slice(first, last + 1);
  const latest = newest.at(-1) ?? heard;
  const say = (message: Recent) => saidIn(username, message);
  const forLumkin = yield* isForLumkin(
    group.id,
    messages.slice(Math.max(0, first - shownBefore), first).map(say),
    newest.map(say),
  );

  if (forLumkin && latest.payload !== null) {
    yield* passOn(username, group, chat, latest.payload, { seq: latest.seq });
  }
  return latest.seq;
});

export const answersUntagged = Effect.gen(function* () {
  const scope = yield* Scope.Scope;
  const groups = new Map<
    string,
    { readonly oneAtATime: Semaphore.Semaphore; decidedUpTo: number }
  >();

  return Effect.fn("telegram.overheard")(function* (heard: Overheard) {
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
