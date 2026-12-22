import { Clock, Data, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { inGroup, kindOf } from "#thread/kind.ts";

export class CantSchedule extends Data.TaggedError("CantSchedule")<{ readonly why: string }> {}

const Calendar = Schema.Struct({
  id: Schema.Int,
  name: Schema.String,
  addsHere: Schema.BooleanFromBit,
});
export type Calendar = typeof Calendar.Type;

const Place = Schema.Struct({ id: Schema.Int, title: Schema.NullOr(Schema.String) });

const placeOf = Effect.fnUntraced(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Schema.Int,
    Result: Place,
    execute: (id) => sql`
      with place as (
        select coalesce((select automations.thread_id from automation_runs
          join automations on automations.id = automation_runs.automation_id
          where automation_runs.thread_id = ${id}), ${id}) as id
      )
      select place.id, (select json_extract(payload, '$.chat.title') from external_messages
        join external_threads on external_threads.id = external_messages.external_thread_id
        where external_threads.thread_id = place.id and direction = 'in'
        order by external_messages.id desc limit 1) as title
      from place
    `,
  });

  return yield* find(threadId);
});

export const calendarsIn = Effect.fn("calendar.calendarsIn")(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;

  if (inGroup(yield* kindOf(threadId))) {
    const place = yield* placeOf(threadId);
    const find = SqlSchema.findAll({
      Request: Schema.Void,
      Result: Calendar,
      execute: () => sql`
        select calendars.id, calendars.name, calendar_access.adds_here is not null as addsHere
        from calendar_access join calendars on calendars.id = calendar_access.calendar_id
        where calendar_access.thread_id = ${place.id} and calendar_access.level = 'edit'
        order by calendars.id
      `,
    });

    return yield* find(undefined);
  }
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Calendar,
    execute: () => sql`select id, name, main is not null as addsHere from calendars order by id`,
  });

  return yield* find(undefined);
});

const startCalendar = Effect.fnUntraced(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const place = yield* placeOf(threadId);
  const insert = SqlSchema.findOne({
    Request: Schema.String,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: (name) =>
      sql`insert into calendars ${sql.insert({ name, created_at: now })} returning id`,
  });
  const name = place.title ?? "Group";
  const { id } = yield* insert(name);

  yield* sql`insert into calendar_access ${sql.insert({
    calendar_id: id,
    thread_id: place.id,
    level: "edit",
    adds_here: 1,
    created_at: now,
  })}`;

  return { id, name, addsHere: true };
});

export const calendarFor = Effect.fn("calendar.calendarFor")(function* (
  threadId: number,
  name?: string,
) {
  const calendars = yield* calendarsIn(threadId);

  if (name === undefined) {
    return calendars.find(({ addsHere }) => addsHere) ?? (yield* startCalendar(threadId));
  }
  const wanted = name.trim().toLowerCase();
  const found = calendars.filter(
    (each) => each.name.toLowerCase() === wanted || String(each.id) === wanted,
  );
  const [only, ...others] = found;

  return only !== undefined && others.length === 0
    ? only
    : yield* new CantSchedule({
        why:
          only === undefined
            ? `There's no calendar called ${name} here. There's ${calendars.map((each) => each.name).join(", ") || "none yet"}.`
            : `More than one calendar is called ${name}. Give the number of one instead: ${found.map(({ id }) => id).join(", ")}.`,
      });
});
