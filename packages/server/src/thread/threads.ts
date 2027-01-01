import { randomUUID } from "node:crypto";

import { Clock, Data, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import type { Content } from "@lumkin/api/content.ts";
import { type RepliedTo, turnFinished } from "@lumkin/api/events.ts";
import { heldIn } from "#held/actions.ts";
import { guestName } from "#people.ts";
import { openAsks } from "./asks.ts";
import { Event, firstEvent, readEvent, readEvents, readTurns, threadChanged } from "./events.ts";
import { findSent, recordSent } from "./idempotency-keys.ts";
import { isInput } from "./queue-kinds.ts";
import { addToQueue, waitingInputs } from "./queue.ts";
import { Wakeup } from "./wakeup.ts";
import { hasFailed, isReply, isWorking } from "./states.ts";

export class ThreadNotFound extends Data.TaggedError("ThreadNotFound")<{
  readonly threadId: string;
}> {}

export const startThread = Effect.fn("threads.start")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const insert = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Id }),
    execute: () =>
      sql`insert into threads ${sql.insert({ id: randomUUID(), created_at: createdAt })} returning id`,
  });

  const { id } = yield* insert(undefined);

  return id;
});

export class NotAMessage extends Data.TaggedError("NotAMessage")<{
  readonly eventId: string;
}> {}

const onlyForLumkin = [
  "instructions",
  "pinned-notes",
  "notes-found",
  "nook-result",
  "script-failed",
  "browser-returned",
  "reacted",
  "deleted",
] as const;

type Shown = Exclude<Event, { type: (typeof onlyForLumkin)[number] }>;

const isShown = (event: Event): event is Shown =>
  onlyForLumkin.every((type) => type !== event.type);

const isMessage = (event: Event) =>
  event.type === "input" ||
  event.type === "sent" ||
  (event.type === "model-responded" && event.data.content.some((part) => part.type === "text"));

export const readMessage = Effect.fn("threads.readMessage")(function* (
  threadId: string,
  eventId: string,
) {
  const event = yield* readEvent(eventId);

  return Option.filter(
    Option.filter(event, isShown),
    (found) => found.threadId === threadId && isMessage(found),
  );
});

export const readOutput = Effect.fn("threads.readOutput")(function* (
  threadId: string,
  eventId: string,
) {
  const event = yield* readEvent(eventId);

  return Option.flatMap(event, (found) =>
    found.threadId === threadId && found.type === "tool-finished"
      ? Option.some({ content: found.data.content })
      : Option.none(),
  );
});

export const startThreadOn = Effect.fn("threads.startOn")(function* (parentEventId: string) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const existing = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ id: Id }),
    execute: (id) => sql`select id from threads where parent_event_id = ${id}`,
  });
  const insert = SqlSchema.findOne({
    Request: Id,
    Result: Schema.Struct({ id: Id }),
    execute: (id) => sql`
      insert into threads ${sql.insert({
        id: randomUUID(),
        parent_event_id: id,
        created_at: createdAt,
      })} returning id
    `,
  });

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const found = yield* existing(parentEventId);
      if (Option.isSome(found)) {
        return found.value.id;
      }
      if (Option.isNone(yield* readMessage(yield* mainThread(), parentEventId))) {
        return yield* new NotAMessage({ eventId: parentEventId });
      }

      return (yield* insert(parentEventId)).id;
    }),
  );
});

export class CantHandOff extends Data.TaggedError("CantHandOff")<{ readonly why: string }> {}

export const handOff = Effect.fn("threads.handOff")(function* (
  fromThread: string,
  messageSeq: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const { wake } = yield* Wakeup;
  const createdAt = yield* Clock.currentTimeMillis;
  const main = yield* mainThread();
  const message = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Schema.Struct({ id: Id, answered: Schema.Int }),
    execute: (seq) => sql`
      select id, exists (
        select 1 from events as later where later.thread_id = events.thread_id
        and later.type = ${turnFinished} and later.seq > events.seq
      ) as answered
      from events where seq = ${seq} and thread_id = ${main} and type = 'input'
    `,
  });
  const existing = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ id: Id, handedOff: Schema.Int }),
    execute: (id) =>
      sql`select id, handed_off as handedOff from threads where parent_event_id = ${id}`,
  });
  const insert = SqlSchema.findOne({
    Request: Id,
    Result: Schema.Struct({ id: Id }),
    execute: (id) => sql`
      insert into threads ${sql.insert({
        id: randomUUID(),
        parent_event_id: id,
        handed_off: 1,
        created_at: createdAt,
      })} returning id
    `,
  });

  if (fromThread !== main) {
    return yield* new CantHandOff({ why: "thread__reply works only in main." });
  }

  const id = yield* sql.withTransaction(
    Effect.gen(function* () {
      const event = yield* message(messageSeq);
      if (Option.isNone(event)) {
        return yield* new CantHandOff({
          why: `There's no message of the owner's with id ${messageSeq}.`,
        });
      }
      const found = yield* existing(event.value.id);
      if (Option.isSome(found)) {
        return found.value.handedOff === 1
          ? found.value.id
          : yield* new CantHandOff({ why: `Message ${messageSeq} has a thread already.` });
      }
      if (event.value.answered === 1) {
        return yield* new CantHandOff({
          why: `Message ${messageSeq} was answered in an earlier turn.`,
        });
      }

      return (yield* insert(event.value.id)).id;
    }),
  );

  yield* wake;
  yield* threadChanged(main);

  return id;
});

export const threadIn = (id: string) => (id === "main" ? mainThread() : Effect.succeed(id));

export const mainThread = Effect.fn("threads.main")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Id }),
    execute: () => sql`select id from threads where main = 1`,
  });

  const { id } = yield* find(undefined);

  return id;
});

export const ensureExists = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ id: Id }),
    execute: (id) => sql`select id from threads where id = ${id}`,
  });

  if (Option.isNone(yield* find(threadId))) {
    return yield* new ThreadNotFound({ threadId });
  }
});

export class KeyUsedElsewhere extends Data.TaggedError("KeyUsedElsewhere")<{
  readonly threadId: string;
}> {}

const sentBefore = (idempotencyKey: string | undefined) =>
  idempotencyKey === undefined ? Effect.succeedNone : findSent(idempotencyKey);

type Arriving = {
  readonly idempotencyKey?: string | undefined;
  readonly forwardedFrom?: string | undefined;
  readonly repliedTo?: typeof RepliedTo.Type | undefined;
  readonly corrects?: string | undefined;
  readonly receivedAt?: number | undefined;
};

const receive = Effect.fnUntraced(function* (
  threadId: string,
  authorId: string,
  content: typeof Content.Type,
  { idempotencyKey, forwardedFrom, repliedTo, corrects, receivedAt }: Arriving,
) {
  const guest = yield* guestName(authorId);
  const { id, createdAt } = yield* addToQueue(threadId, {
    kind: "message",
    data: {
      authorId,
      ...(Option.isNone(guest) ? {} : { authorName: guest.value }),
      ...(forwardedFrom === undefined ? {} : { forwardedFrom }),
      ...(repliedTo === undefined ? {} : { repliedTo }),
      ...(corrects === undefined ? {} : { corrects }),
      ...(receivedAt === undefined ? {} : { receivedAt }),
      content,
    },
  });

  if (idempotencyKey !== undefined) {
    yield* recordSent(idempotencyKey, { threadId, id, createdAt });
  }

  return { id, createdAt };
});

export const sendMessage = Effect.fn("threads.send")(function* (
  threadId: string,
  authorId: string,
  content: typeof Content.Type,
  arriving: Arriving = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const { wake } = yield* Wakeup;

  return yield* sql
    .withTransaction(
      Effect.gen(function* () {
        yield* ensureExists(threadId);
        const before = yield* sentBefore(arriving.idempotencyKey);

        if (Option.isNone(before)) {
          return yield* receive(threadId, authorId, content, arriving);
        }
        if (before.value.threadId !== threadId) {
          return yield* new KeyUsedElsewhere({ threadId: before.value.threadId });
        }

        return { id: before.value.id, createdAt: before.value.createdAt };
      }),
    )
    .pipe(Effect.tap(() => Effect.andThen(wake, threadChanged(threadId))));
});

const Parts = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      type: Schema.String,
      text: Schema.optionalKey(Schema.String),
      name: Schema.optionalKey(Schema.String),
    }),
  ),
);

const previewLength = 1000;

const preview = (parts: typeof Parts.Type) => {
  const text = parts.flatMap(({ type, text }) => (type === "text" && text ? [text] : []));
  const said = (
    text.length > 0
      ? text.join("\n\n")
      : parts.flatMap(({ name }) => (name ? [name] : [])).join(" ")
  ).trim();

  return said.length > previewLength ? `${said.slice(0, previewLength - 1)}…` : said;
};

const threadsOn = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({
      id: Id,
      parentEventId: Id,
      replies: Schema.Int,
      latest: Schema.NullOr(Parts),
      working: Schema.Int,
      unread: Schema.Int,
      asking: Schema.Int,
    }),
    execute: (id) => sql`
      select threads.id, threads.parent_event_id as parentEventId,
        (select count(*) from events where events.thread_id = threads.id
          and (type in ('input', 'sent') or ${sql.literal(isReply)}))
          + (select count(*) from queue
            where queue.thread_id = threads.id and ${sql.literal(isInput)}) as replies,
        coalesce(
          (select json_extract(data, '$.content') from queue
            where queue.thread_id = threads.id and ${sql.literal(isInput)}
            order by seq desc limit 1),
          (select case when json_array_length(data, '$.content') = 0
              then json_array(json_object('type', 'text', 'text', json_extract(data, '$.event.title')))
              else json_extract(data, '$.content') end
            from events where events.thread_id = threads.id
            and (type in ('input', 'sent') or ${sql.literal(isReply)})
            order by seq desc limit 1)
        ) as latest,
        ${sql.literal(isWorking("threads.id"))} as working,
        exists (select 1 from events where events.thread_id = threads.id
          and events.seq > coalesce(threads.read_up_to, 0)
          and (type = 'sent' or ${sql.literal(isReply)} or ${sql.literal(hasFailed)})) as unread,
        (exists (select 1 from asks where asks.thread_id = threads.id)
          or exists (select 1 from held_actions where held_actions.thread_id = threads.id
            and state in ('waiting', 'asked'))) as asking
      from threads join events as parent on parent.id = threads.parent_event_id
      where parent.thread_id = ${id}
      order by parent.seq
    `,
  });

  return (yield* find(threadId)).map(({ latest, working, unread, asking, ...thread }) => ({
    ...thread,
    latest: latest === null ? null : preview(latest),
    working: working === 1,
    unread: unread === 1,
    asking: asking === 1,
  }));
});

const threadRow = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Id,
    Result: Schema.Struct({
      main: Schema.BooleanFromBit,
      parentEventId: Schema.NullOr(Id),
      readUpTo: Schema.NullOr(Schema.Int),
    }),
    execute: (id) => sql`
      select main is not null as main, parent_event_id as parentEventId,
        read_up_to as readUpTo from threads where id = ${id}
    `,
  });

  return yield* find(threadId);
});

export const forkOf = Effect.fnUntraced(function* (threadId: string) {
  const { parentEventId } = yield* threadRow(threadId);

  return parentEventId === null ? undefined : { threadId, parentEventId };
});

export const markRead = Effect.fn("threads.markRead")(function* (threadId: string, upTo: number) {
  const sql = yield* SqlClient.SqlClient;

  yield* ensureExists(threadId);
  const moved = yield* sql`
    with last as (select coalesce(max(seq), 0) as seq from events where thread_id = ${threadId})
    update threads set read_up_to = min(${upTo}, (select seq from last))
    where id = ${threadId} and coalesce(read_up_to, 0) < min(${upTo}, (select seq from last))
    returning id
  `;

  if (moved.length > 0) {
    yield* threadChanged(threadId);
  }
});

const turnsPerPage = 50;

const earlierThan = Effect.fnUntraced(function* (threadId: string, [first]: ReadonlyArray<Event>) {
  return first === undefined || first.seq === (yield* firstEvent(threadId)) ? null : first.seq;
});

const cardsIn = (events: ReadonlyArray<Event>) =>
  events.flatMap(({ type, data }) =>
    type === "sent" && data.card !== undefined
      ? [data.card.id]
      : (type === "tool-finished" && data.held !== undefined) ||
          (type === "answered" && data.answer === "settled")
        ? [data.toolCallId]
        : [],
  );

export const readThread = Effect.fn("threads.read")(function* (threadId: string, after?: number) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* ensureExists(threadId);
      const { main, parentEventId, readUpTo } = yield* threadRow(threadId);
      const events =
        after === undefined
          ? yield* readTurns(threadId, {
              turns: turnsPerPage,
              ...(main || readUpTo === null ? {} : { reaching: readUpTo }),
            })
          : yield* readEvents(threadId, after);

      return {
        parent:
          parentEventId === null
            ? null
            : Option.getOrNull(Option.filter(yield* readEvent(parentEventId), isShown)),
        earlier: yield* earlierThan(threadId, events),
        readUpTo,
        events: events.filter(isShown),
        waiting: yield* waitingInputs(threadId),
        asks: yield* openAsks(threadId),
        held: yield* heldIn(threadId, cardsIn(events)),
        threads: yield* threadsOn(threadId),
      };
    }),
  );
});

export const threadIsWorking = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [thread] = yield* sql<{ working: number }>`
    select ${sql.literal(isWorking("threads.id"))} as working from threads where id = ${threadId}
  `;

  return thread?.working === 1;
});

export const readEarlier = Effect.fn("threads.readEarlier")(function* (
  threadId: string,
  before: number,
) {
  yield* ensureExists(threadId);
  const events = yield* readTurns(threadId, { turns: turnsPerPage, before });

  return {
    events: events.filter(isShown),
    earlier: yield* earlierThan(threadId, events),
    held: yield* heldIn(threadId, cardsIn(events)),
  };
});
