import { Cause, Clock, Context, Duration, Effect, Exit, Layer, Option, Stream } from "effect";

import {
  accountOwner,
  giveGroup,
  groupOwner,
  linkAccount,
  moveNooks,
  pairingWith,
} from "#control/linked.ts";
import { findPoll } from "#control/sent-polls.ts";
import { en } from "@lumkin/words/en.ts";
import { Members } from "#member/members.ts";
import { Updates } from "#updates.ts";
import {
  type Arrived,
  type Channel,
  Channels,
  type ChannelFailed,
  type Connection,
  type ExternalThread,
} from "./channel.ts";
import { type Answer, type ForMember, Inbox } from "./inbox.ts";
import { addressesLumkin } from "./said.ts";

const inboxOf = Effect.fnUntraced(function* (memberId: string) {
  const { open } = yield* Members;

  return Context.get(yield* open(memberId), Inbox);
}, Effect.scoped);

const pair = Effect.fn("external.pair")(function* (
  { provider, name, connection }: Channel,
  { code, by, externalId }: Extract<Arrived, { readonly kind: "code" }>,
) {
  const link = yield* pairingWith(provider, code);

  if (Option.isNone(link)) {
    return null;
  }
  const { memberId, expired } = link.value;
  const inbox = yield* inboxOf(memberId);
  const words = yield* inbox.words;

  if (expired) {
    return words.channelLinkExpired;
  }
  if (Option.exists(yield* accountOwner(provider, by.id), (other) => other !== memberId)) {
    return words.channelTaken({ app: name });
  }

  yield* inbox.knowOwner(provider, by, externalId);
  yield* linkAccount(provider, by.id, memberId);
  yield* inbox.connected(connection);

  return words.channelPaired;
});

const ownerOfGroup = Effect.fnUntraced(function* (
  provider: string,
  { id, formerly }: ExternalThread,
) {
  const owner = yield* groupOwner(provider, id);

  if (formerly !== undefined) {
    yield* moveNooks(provider, formerly, id);
  }
  if (Option.isSome(owner) || formerly === undefined) {
    return owner;
  }
  const before = yield* groupOwner(provider, formerly);

  if (Option.isSome(before)) {
    yield* giveGroup(provider, id, before.value);
  }
  return before;
});

type Route =
  | { readonly memberId: string; readonly arrived: ForMember }
  | { readonly answer?: Answer };

const nobody: Route = {};

const route = Effect.fn("external.route")(function* (channel: Channel, arrived: Arrived) {
  const { provider } = channel;
  const to = (memberId: Option.Option<string>, arrived: ForMember, otherwise: Route = {}): Route =>
    Option.match(memberId, {
      onNone: () => otherwise,
      onSome: (id) => ({ memberId: id, arrived }),
    });

  switch (arrived.kind) {
    case "code": {
      const text = yield* pair(channel, arrived);

      return text === null
        ? nobody
        : { answer: { kind: "reply", externalId: arrived.externalId, text } as const };
    }
    case "press":
      return to(yield* accountOwner(provider, arrived.by), arrived, {
        answer: { kind: "acknowledge", id: arrived.id },
      });
    case "blocked":
      return to(yield* accountOwner(provider, arrived.by), arrived);
    case "added": {
      const { external, by, broadcast } = arrived;
      const memberId = yield* accountOwner(provider, by);

      if (Option.isNone(memberId)) {
        return { answer: { kind: "leave", externalId: external.id } as const };
      }
      if (broadcast) {
        return nobody;
      }
      yield* giveGroup(provider, external.id, memberId.value);

      return to(memberId, arrived);
    }
    case "poll-vote": {
      const { kind: _, pollId, ...vote } = arrived;
      const poll = yield* findPoll(provider, pollId);

      return Option.match(poll, {
        onNone: () => nobody,
        onSome: ({ memberId, externalId: id, audience, messageId }): Route => ({
          memberId,
          arrived: { ...vote, kind: "response", external: { id, audience }, to: messageId },
        }),
      });
    }
    case "shared-history":
      return to(yield* groupOwner(provider, arrived.external.id), arrived);
    case "deleted":
    case "response": {
      const { external } = arrived;
      const by = arrived.kind === "deleted" ? arrived.by : arrived.by.id;

      return to(
        yield* external.audience === "shared"
          ? groupOwner(provider, external.id)
          : accountOwner(provider, by),
        arrived,
      );
    }
    case "edit":
    case "message": {
      const { external, message } = arrived;

      if (external.audience === "shared") {
        return to(
          yield* arrived.kind === "edit"
            ? groupOwner(provider, external.id)
            : ownerOfGroup(provider, external),
          arrived,
        );
      }
      return message.from === undefined
        ? nobody
        : to(yield* accountOwner(provider, message.from.id), arrived);
    }
  }
});

const follow = (channel: Channel, route: Route) =>
  "memberId" in route
    ? Effect.flatMap(inboxOf(route.memberId), ({ take }) => take(channel, route.arrived))
    : Effect.succeed(Option.fromUndefinedOr(route.answer));

export const answer = Effect.fn("external.answer")(function* (channel: Channel, arrived: Arrived) {
  return yield* follow(channel, yield* route(channel, arrived));
});

const say = (channel: Channel, answer: Answer) => {
  const orWarn = (said: Effect.Effect<void, ChannelFailed>, what: string) =>
    Effect.catch(said, () => Effect.logWarning(`Couldn't ${what} on ${channel.name}`));

  switch (answer.kind) {
    case "reply":
      return orWarn(channel.reply(answer.externalId, answer.text), "reply");
    case "leave":
      return orWarn(channel.leave(answer.externalId), "leave a group");
    case "acknowledge":
      return orWarn(channel.acknowledge(answer.id, answer.text), "answer a button");
  }
};

const triesFor = Duration.minutes(1);
const longestWait = 10_000;

const trying = Effect.fnUntraced(function* <A, E, R>(
  { name }: Channel,
  effect: Effect.Effect<A, E, R>,
  until: number,
) {
  for (let wait = 1000; ; wait = Math.min(wait * 2, longestWait)) {
    const exit = yield* Effect.exit(effect);

    if (Exit.isSuccess(exit)) {
      return Option.some(exit.value);
    }
    if (Cause.hasInterruptsOnly(exit.cause)) {
      return yield* Effect.interrupt;
    }
    const again = (yield* Clock.currentTimeMillis) + wait <= until;

    yield* Effect.logWarning(
      `Couldn't handle what arrived from ${name}${again ? ", trying again" : ""}`,
      exit.cause,
    );
    if (!again) {
      return Option.none<A>();
    }
    yield* Effect.sleep(wait);
  }
});

const awaitsAnswer = ({ external, message }: Extract<Arrived, { readonly kind: "message" }>) =>
  message.from?.is === "person" && (external.audience === "private" || addressesLumkin(message));

const wordsFor = (route: Option.Option<Route>) =>
  Option.isSome(route) && "memberId" in route.value
    ? inboxOf(route.value.memberId).pipe(
        Effect.flatMap(({ words }) => words),
        Effect.catchCause(() => Effect.succeed(en)),
      )
    : Effect.succeed(en);

export const handle = Effect.fn("external.handle")(function* (
  channel: Channel,
  all: ReadonlyArray<Arrived>,
) {
  type Routed = { readonly arrived: Arrived; readonly route: Option.Option<Route> };

  const until = (yield* Clock.currentTimeMillis) + Duration.toMillis(triesFor);
  const work = new Map<string, Array<Routed>>();
  const told = new Set<string>();

  for (const arrived of all) {
    const routed = yield* trying(
      channel,
      route(channel, arrived),
      arrived.kind === "press" ? 0 : until,
    );
    const key = Option.isSome(routed) && "memberId" in routed.value ? routed.value.memberId : "";

    work.set(key, [...(work.get(key) ?? []), { arrived, route: routed }]);
  }

  const sayNotSaved = Effect.fnUntraced(function* ({ arrived, route }: Routed) {
    if (arrived.kind !== "message" || !awaitsAnswer(arrived) || told.has(arrived.external.id)) {
      return;
    }
    const { id: externalId } = arrived.external;

    told.add(externalId);
    yield* say(channel, {
      kind: "reply",
      externalId,
      text: (yield* wordsFor(route)).channelNotSaved,
    });
  });

  yield* Effect.forEach(
    work.values(),
    Effect.forEach(
      (routed) => {
        const { arrived, route } = routed;
        const handled = Effect.gen(function* () {
          const answer = Option.isNone(route)
            ? Option.none()
            : yield* trying(
                channel,
                follow(channel, route.value),
                arrived.kind === "press" ? 0 : until,
              );

          if (Option.isNone(answer)) {
            yield* sayNotSaved(routed);
          } else if (Option.isSome(answer.value)) {
            yield* say(channel, answer.value.value);
          }
        });

        return arrived.kind === "press" ? Effect.uninterruptible(handled) : handled;
      },
      { discard: true },
    ),
    { concurrency: "unbounded", discard: true },
  );
});

const tellMembers = Effect.gen(function* () {
  const { opened } = yield* Members;

  yield* Effect.forEach(
    yield* opened,
    (lumkin) => Context.get(lumkin, Updates).send({ type: "connections-changed" }),
    { discard: true },
  );
}).pipe(Effect.scoped);

const listenTo = Effect.fnUntraced(function* (connection: Connection) {
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof handle>>>();

  yield* connection.pipe(
    Stream.drop(1),
    Stream.runForEach(() => tellMembers),
    Effect.forkScoped,
  );
  yield* connection.pipe(
    Stream.switchMap(
      Option.match({
        onNone: () => Stream.never,
        onSome: (channel) =>
          Stream.fromEffect(
            channel.listen((arrived) => Effect.provide(handle(channel, arrived), services)),
          ),
      }),
    ),
    Stream.runDrain,
    Effect.forkScoped,
  );
});

export const Listening = Layer.effectDiscard(
  Effect.flatMap(Channels, Effect.forEach(listenTo, { discard: true })),
);
