import { constants, DatabaseSync } from "node:sqlite";

import { Schema } from "effect";

import { Id } from "@lumkin/api/ids.ts";

const CalendarRow = Schema.Struct({
  id: Id,
  on_date: Schema.NullOr(Schema.String),
  title: Schema.String,
  starts: Schema.String,
  ends: Schema.String,
  all_day: Schema.Int,
  calendar: Schema.String,
  service: Schema.NullOr(Schema.String),
  place: Schema.String,
  notes: Schema.String,
  repeats: Schema.NullOr(Schema.String),
  added_by: Schema.String,
  busy: Schema.Int,
  visibility: Schema.String,
});
export type CalendarRow = typeof CalendarRow.Type;

export const Question = Schema.Struct({
  file: Schema.String,
  sql: Schema.String,
  zone: Schema.String,
  now: Schema.Int,
  within: Schema.Int,
  calendar: Schema.Array(CalendarRow),
});

export const Answer = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    columns: Schema.Array(Schema.String),
    rows: Schema.Array(Schema.Array(Schema.Json)),
    more: Schema.Boolean,
  }),
  Schema.Struct({ ok: Schema.Literal(false), message: Schema.String }),
]);

const mostRows = 1000;
const mostText = 2_000_000;
const longestValue = 10_000_000;
const longestWait = 5000;

const readable = new Set([
  "message_text",
  "tool_call",
  "threads",
  "people",
  "identities",
  "external_threads",
  "automations",
  "automation_runs",
  "nook_builds",
  "json_each",
  "json_tree",
]);

const offered = ["messages", "threads", "tool_calls", "calendar"];

const columns = Object.keys(CalendarRow.fields).join(", ");

const views = `
  create temp table calendar (${columns});

  create temp view messages as
  select message_text.seq as id, message_text.thread_id,
    local_time(message_text.sent_at) as at,
    case
      when message_text.author_id is null or automation_runs.id is not null
        or nook_builds.id is not null then 'lumkin'
      when people.owner = 1 then 'owner'
      else coalesce((select name from identities where person_id = people.id
        order by created_at desc, id limit 1), 'someone')
    end as who,
    message_text.text
  from message_text
  left join people on people.id = message_text.author_id
  left join automation_runs on automation_runs.thread_id = message_text.thread_id
  left join nook_builds on nook_builds.thread_id = message_text.thread_id;

  create temp view threads as
  select main.threads.id,
    case
      when main.threads.main = 1 then 'main'
      when main.threads.parent_event_id is not null then 'off main'
      when automation_runs.id is not null then 'automation'
      when nook_builds.id is not null then 'nook'
      when external_threads.audience = 'private' then 'private chat'
      else 'group'
    end as kind,
    coalesce(automations.name, nook_builds.name, external_threads.name) as title,
    parent.seq as parent_message_id,
    local_time(main.threads.created_at) as started_at
  from main.threads
  left join message_text as parent on parent.event_id = main.threads.parent_event_id
  left join external_threads on external_threads.thread_id = main.threads.id
  left join automation_runs on automation_runs.thread_id = main.threads.id
  left join automations on automations.id = automation_runs.automation_id
  left join nook_builds on nook_builds.thread_id = main.threads.id;

  create temp view tool_calls as
  select id, thread_id, name, input, result, failed, local_time(started_at) as started_at,
    local_time(finished_at) as finished_at
  from tool_call;
`;

const clockIn = (zone: string) => {
  const quarter = 900_000;
  const offsets = new Map<number, number>();

  return (time: unknown) => {
    if (typeof time !== "number") {
      return null;
    }
    const near = Math.floor(time / quarter);
    const offset =
      offsets.get(near) ??
      Temporal.Instant.fromEpochMilliseconds(time).toZonedDateTimeISO(zone).offsetNanoseconds / 1e6;

    offsets.set(near, offset);

    return Temporal.Instant.fromEpochMilliseconds(time + offset)
      .toString()
      .slice(0, 19)
      .replace("T", " ");
  };
};

const permitting =
  (hidden: ReadonlySet<string>) =>
  (action: number, table: string | null, database: string | null) => {
    switch (action) {
      case constants.SQLITE_SELECT:
      case constants.SQLITE_RECURSIVE:
      case constants.SQLITE_FUNCTION:
        return true;
      case constants.SQLITE_READ: {
        const name = table?.toLowerCase() ?? "";

        return database === null
          ? !hidden.has(name)
          : database === "temp"
            ? offered.includes(name)
            : readable.has(name);
      }
      default:
        return false;
    }
  };

const hiddenIn = (database: DatabaseSync) =>
  new Set(
    database
      .prepare("select name from sqlite_master where type = 'table'")
      .all()
      .map(({ name }) => String(name).toLowerCase())
      .filter((name) => !readable.has(name)),
  );

const written = (value: unknown): Schema.Json =>
  typeof value === "string" || typeof value === "number"
    ? value
    : value instanceof Uint8Array
      ? `[${value.length} bytes]`
      : null;

const problemOf = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);

  return /not authorized|authorization denied|prohibited|no such table/.test(message)
    ? `Only SELECT works here, on ${offered.join(", ")}.`
    : message;
};

export const answer = ({
  file,
  sql,
  zone,
  now,
  calendar,
}: typeof Question.Type): typeof Answer.Type => {
  using database = new DatabaseSync(file, {
    readOnly: true,
    timeout: longestWait,
    limits: { length: longestValue },
  });
  const localTime = clockIn(zone);

  database.function("local_time", { deterministic: true }, localTime);
  database.function("now", { deterministic: true }, () => localTime(now));
  database.exec(views);

  const insert = database.prepare(
    `insert into calendar (${columns}) values (${columns.replaceAll(/\w+/g, ":$&")})`,
  );
  database.exec("begin");
  for (const row of calendar) {
    insert.run(row);
  }
  database.exec("commit");
  const permitted = permitting(hiddenIn(database));

  database.setAuthorizer((action, table, _column, from) =>
    permitted(action, table, from) ? constants.SQLITE_OK : constants.SQLITE_DENY,
  );

  try {
    const asked = sql.trim().replace(/;$/, "");
    const statement = database.prepare(asked);

    if (statement.sourceSQL.trim() !== asked) {
      return { ok: false, message: "Give one SELECT at a time." };
    }
    statement.setReturnArrays(true);
    const rows: Array<ReadonlyArray<Schema.Json>> = [];
    let text = 0;

    for (const row of statement.iterate()) {
      const values = Object.values(row).map(written);

      text += JSON.stringify(values).length;
      if (rows.length === mostRows || text > mostText) {
        return { ok: true, columns: statement.columns().map(({ name }) => name), rows, more: true };
      }
      rows.push(values);
    }

    return { ok: true, columns: statement.columns().map(({ name }) => name), rows, more: false };
  } catch (error) {
    return { ok: false, message: problemOf(error) };
  }
};
