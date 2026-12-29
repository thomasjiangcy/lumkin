import { Context, Effect, Layer, Option, Stream } from "effect";

import {
  accountOwner,
  giveGroup,
  groupOwner,
  linkAccount,
  moveNooks,
  pairingWith,
} from "#control/linked.ts";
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

const inboxOf = Effect.fnUntraced(function* (memberId: string) {
  const { open } = yield* Members;

  return Context.get(yield* open(memberId), Inbox);
}, Effect.scoped);

const pair = Effect.fn("external.pair")(function* (
  { provider, name, connection }: Channel,
  { code, by }: Extract<Arrived, { readonly kind: "code" }>,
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

  yield* inbox.knowOwner(provider, by);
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

const orNothing = <A, E, R>(channel: Channel, effect: Effect.Effect<A, E, R>, otherwise: A) =>
  Effect.catchCause(effect, (cause) =>
    Effect.as(
      Effect.logWarning(`Couldn't handle what arrived from ${channel.name}`, cause),
      otherwise,
    ),
  );

const handle = Effect.fn("external.handle")(function* (
  channel: Channel,
  all: ReadonlyArray<Arrived>,
) {
  const work = new Map<string, Array<{ readonly arrived: Arrived; readonly route: Route }>>();

  for (const arrived of all) {
    const routed = yield* orNothing(channel, route(channel, arrived), nobody);
    const key = "memberId" in routed ? routed.memberId : "";

    work.set(key, [...(work.get(key) ?? []), { arrived, route: routed }]);
  }
  yield* Effect.forEach(
    work.values(),
    Effect.forEach(
      ({ arrived, route }) => {
        const handled = orNothing(channel, follow(channel, route), Option.none()).pipe(
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.void,
              onSome: (answer) => say(channel, answer),
            }),
          ),
        );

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
