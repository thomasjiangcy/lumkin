import { Clock, Effect, Schema, Tuple } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import {
  type Drawing,
  type Front,
  HandOver,
  Look,
  OtherLook,
  type Ran,
  Shows,
} from "@lumkin/api/work.ts";
import { threadChanged } from "#thread/events.ts";

const kind = <const Kind extends string, Fields extends Schema.Struct.Fields>(
  kind: Kind,
  fields: Fields,
) =>
  Schema.Struct({
    kind: Schema.Literal(kind),
    data: Schema.fromJsonString(Schema.Struct(fields)),
  });

const text = { text: Schema.String };

const NewChange = Schema.Union([
  kind("named", { name: Schema.String }),
  kind("meant", text),
  kind("noted", text),
  kind("decided", text),
  kind("asked", text),
  kind("settled", { open: Schema.Int, as: Schema.String }),
  kind("dropped", text),
  kind("drew", {
    look: Look,
    shows: Shows,
    html: Schema.String,
    css: Schema.String,
    changed: Schema.Array(Schema.String),
    did: Schema.String,
  }),
  kind("offered", { looks: Schema.Array(OtherLook) }),
  kind("went-back", { to: Schema.Int }),
  kind("ran", {
    command: Schema.String,
    path: Schema.NullOr(Schema.String),
    output: Schema.NullOr(Schema.String),
    did: Schema.String,
  }),
  kind("handed-over", HandOver.fields),
  kind("started", { piece: Id }),
  kind("sent-on", { piece: Id }),
]);
export type NewChange = typeof NewChange.Type;

const Change = NewChange.mapMembers(
  Tuple.map(Schema.fieldsAssign({ seq: Schema.Int, createdAt: Schema.Int })),
);
export type Change = typeof Change.Type;

export const changesIn = Effect.fn("work.changesIn")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;

  return yield* SqlSchema.findAll({
    Request: Id,
    Result: Change,
    execute: (id) => sql`
      select seq, kind, data, created_at as createdAt from work_changes
      where thread_id = ${id} order by seq
    `,
  })(threadId);
});

export const record = Effect.fn("work.record")(function* (
  threadId: string,
  changes: ReadonlyArray<NewChange>,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const insert = SqlSchema.void({
    Request: NewChange,
    execute: (change) =>
      sql`insert into work_changes ${sql.insert({ ...change, thread_id: threadId, created_at: now })}`,
  });

  yield* sql.withTransaction(Effect.forEach(changes, insert, { discard: true }));
  yield* threadChanged(threadId);
});

export type Open = { readonly id: number; readonly text: string };

export type Work = {
  readonly name: string | null;
  readonly purpose: string | null;
  readonly notes: ReadonlyArray<string>;
  readonly decided: ReadonlyArray<string>;
  readonly open: ReadonlyArray<Open>;
  readonly front: typeof Front.Type;
  readonly drawing: typeof Drawing.Type | null;
  readonly drawings: ReadonlyArray<typeof Drawing.Type & { readonly did: string }>;
  readonly ran: typeof Ran.Type | null;
  readonly handOver: typeof HandOver.Type | null;
  readonly started: { readonly piece: string; readonly at: number } | null;
  readonly sentTo: { readonly piece: string; readonly version: number } | null;
};

const nothing: Work = {
  name: null,
  purpose: null,
  notes: [],
  decided: [],
  open: [],
  front: "notes",
  drawing: null,
  drawings: [],
  ran: null,
  handOver: null,
  started: null,
  sentTo: null,
};

const after = (work: Work, change: Change): Work => {
  switch (change.kind) {
    case "named":
      return { ...work, name: change.data.name };
    case "meant":
      return { ...work, purpose: change.data.text };
    case "noted":
      return { ...work, notes: [...work.notes, change.data.text] };
    case "decided":
      return { ...work, decided: [...work.decided, change.data.text] };
    case "asked":
      return { ...work, open: [...work.open, { id: change.seq, text: change.data.text }] };
    case "settled":
      return {
        ...work,
        open: work.open.filter(({ id }) => id !== change.data.open),
        decided: [...work.decided, change.data.as],
      };
    case "dropped": {
      const isOther = (text: string) => text !== change.data.text;

      return {
        ...work,
        notes: work.notes.filter(isOther),
        decided: work.decided.filter(isOther),
        open: work.open.filter(({ text }) => isOther(text)),
      };
    }
    case "drew": {
      const drawing = { ...change.data, version: change.seq, looks: [] };

      return {
        ...work,
        front: "drawing",
        drawing,
        drawings: [...work.drawings, drawing],
        handOver: null,
      };
    }
    case "offered":
      return work.drawing === null
        ? work
        : { ...work, drawing: { ...work.drawing, looks: change.data.looks } };
    case "went-back": {
      const drawing = work.drawings.find(({ version }) => version === change.data.to);

      return drawing === undefined
        ? work
        : { ...work, front: "drawing", drawing: { ...drawing, changed: [] }, handOver: null };
    }
    case "ran":
      return {
        ...work,
        front: "running",
        ran: {
          version: change.seq,
          command: change.data.command,
          path: change.data.path,
          output: change.data.output,
        },
        handOver: null,
      };
    case "handed-over":
      return { ...work, handOver: change.data };
    case "started":
      return { ...work, started: { piece: change.data.piece, at: change.createdAt } };
    case "sent-on":
      return { ...work, sentTo: { piece: change.data.piece, version: change.seq } };
  }
};

export const workFrom = (changes: ReadonlyArray<Change>) => changes.reduce(after, nothing);

export const workIn = Effect.fn("work.in")((threadId: string) =>
  Effect.map(changesIn(threadId), workFrom),
);
