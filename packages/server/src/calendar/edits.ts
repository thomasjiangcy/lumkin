import { Data, Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

import { howToAllow } from "#connections/connectors.ts";
import { inGroup, kindOf } from "#thread/kind.ts";
import { CantSchedule } from "./calendars.ts";
import { type Copied, copiedCalendars, keepChanges } from "./copies.ts";
import { type Row, rowsAbout } from "./rows.ts";
import { timesOn } from "./series.ts";
import {
  type Besides,
  CalendarServices,
  type ChangedMeanwhile,
  type Fields,
  permissionWords,
  type ServiceEvent,
  type ServiceFailed,
  type Write,
} from "./services.ts";
import { CalendarSync } from "./sync.ts";

export interface Where {
  readonly id: string;
  readonly on: string | null;
}

export interface Asked extends Besides {
  readonly emailGuests?: boolean;
}

interface Planned {
  readonly calendar: Copied;
  readonly row: Row;
  readonly guests: Row["guests"];
  readonly write: (addedAs: string | undefined) => Write;
}

class NotYet extends Data.TaggedError("NotYet")<{
  readonly before: ReadonlyArray<Row>;
  readonly planned: ReadonlyArray<Planned>;
}> {}

const fieldsOf = (row: Omit<Fields, never>): Fields => ({
  title: row.title,
  place: row.place,
  notes: row.notes,
  busy: row.busy,
  visibility: row.visibility,
  starts: row.starts,
  ends: row.ends,
  timeZone: row.timeZone,
  recurrence: row.recurrence,
});

const differing = (was: Fields, now: Fields): Partial<Fields> => ({
  ...(was.title === now.title ? {} : { title: now.title }),
  ...(was.place === now.place ? {} : { place: now.place }),
  ...(was.notes === now.notes ? {} : { notes: now.notes }),
  ...(was.busy === now.busy ? {} : { busy: now.busy }),
  ...(was.visibility === now.visibility ? {} : { visibility: now.visibility }),
  ...(was.starts === now.starts && was.ends === now.ends && was.timeZone === now.timeZone
    ? {}
    : { starts: now.starts, ends: now.ends, timeZone: now.timeZone }),
  ...(was.recurrence.join("\n") === now.recurrence.join("\n")
    ? {}
    : { recurrence: now.recurrence, timeZone: now.timeZone }),
});

const isEmpty = (given: object) => Object.keys(given).length === 0;

const besidesOf = ({ addGuests, removeGuests, videoCall, response }: Asked): Besides => ({
  ...(addGuests === undefined ? {} : { addGuests }),
  ...(removeGuests === undefined ? {} : { removeGuests }),
  ...(videoCall === undefined ? {} : { videoCall }),
  ...(response === undefined ? {} : { response }),
});

const datePlan = (
  calendar: Copied,
  series: Row,
  before: Row | undefined,
  date: Row,
  besides: Besides,
): ReadonlyArray<Planned> => {
  const { originalStart } = date;

  if (originalStart === null) {
    return [];
  }
  const usual = { ...series, ...timesOn(series, originalStart), recurrence: [] };
  const fields = differing(before ?? usual, date);
  const cancelled = date.status === "cancelled";
  const target = (addedAs: string | undefined) => ({
    externalId: before?.externalId ?? addedAs ?? series.externalId ?? "",
    date:
      before?.externalId === undefined || before.externalId === null
        ? { originalStart, timeZone: series.timeZone }
        : null,
    etag: before?.etag ?? null,
  });

  return cancelled
    ? before?.status === "cancelled"
      ? []
      : [
          {
            calendar,
            row: date,
            guests: (before ?? series).guests,
            write: (id) => ({ kind: "remove", target: target(id) }),
          },
        ]
    : isEmpty(fields) && isEmpty(besides)
      ? []
      : [
          {
            calendar,
            row: date,
            guests: (before ?? series).guests,
            write: (id) => ({ kind: "change", target: target(id), fields, besides }),
          },
        ];
};

const planFor = (
  before: ReadonlyArray<Row>,
  after: ReadonlyArray<Row>,
  calendars: ReadonlyMap<string, Copied>,
  where: Where,
  asked: Besides,
): ReadonlyArray<Planned> => {
  const old = new Map(before.map((row) => [row.id, row]));
  const plans = after
    .filter(({ seriesId }) => seriesId === null)
    .map((main) => {
      const was = old.get(main.id);
      const from = was === undefined ? undefined : calendars.get(was.calendarId);
      const to = main.deletedAt === null ? calendars.get(main.calendarId) : undefined;
      const moved = was === undefined || was.calendarId !== main.calendarId;
      const dates = after.filter(({ seriesId }) => seriesId === main.id);
      const guests = was?.guests ?? main.guests;
      const besides = where.id === main.id && where.on === null ? asked : {};
      const besidesOn = (date: Row) =>
        where.id === main.id && where.on === date.originalStart ? asked : {};
      const target = {
        externalId: was?.externalId ?? "",
        date: null,
        etag: moved ? null : (was?.etag ?? null),
      };
      const removing: ReadonlyArray<Planned> =
        from !== undefined && was?.externalId && from.id !== to?.id
          ? [{ calendar: from, row: was, guests, write: () => ({ kind: "remove", target }) }]
          : [];

      if (to === undefined) {
        return { changes: [], adds: [], removes: removing };
      }
      if (moved) {
        const invited = main.guests.map(({ email }) => email);

        return {
          changes: [],
          adds: [
            {
              calendar: to,
              row: main,
              guests,
              write: () => ({
                kind: "add" as const,
                id: main.id,
                fields: fieldsOf(main),
                besides: {
                  ...besides,
                  ...(invited.length === 0 && besides.addGuests === undefined
                    ? {}
                    : { addGuests: [...invited, ...(besides.addGuests ?? [])] }),
                  ...(main.videoLink === "" ? {} : { videoCall: besides.videoCall ?? true }),
                },
              }),
            },
            ...dates.flatMap((date) => datePlan(to, main, undefined, date, besidesOn(date))),
          ],
          removes: removing,
        };
      }
      const fields = differing(was, main);

      return {
        changes:
          isEmpty(fields) && isEmpty(besides)
            ? dates.flatMap((date) =>
                datePlan(
                  to,
                  main,
                  before.find(
                    ({ seriesId, originalStart }) =>
                      seriesId === main.id && originalStart === date.originalStart,
                  ),
                  date,
                  besidesOn(date),
                ),
              )
            : [
                {
                  calendar: to,
                  row: main,
                  guests,
                  write: () => ({ kind: "change" as const, target, fields, besides }),
                },
                ...(fields.starts === undefined
                  ? []
                  : dates.flatMap((date) => datePlan(to, main, undefined, date, {}))),
              ],
        adds: [],
        removes: removing,
      };
    });

  return [
    ...plans.flatMap(({ changes }) => changes),
    ...plans.flatMap(({ adds }) => adds),
    ...plans.flatMap(({ removes }) => removes),
  ];
};

const namesOf = (guests: Row["guests"]) =>
  [...new Map(guests.map(({ email, name }) => [email, name === "" ? email : name])).values()].join(
    ", ",
  );

const checkGuests = Effect.fnUntraced(function* (
  threadId: string,
  planned: ReadonlyArray<Planned>,
  before: ReadonlyArray<Row>,
  asked: Asked,
) {
  const existing = new Set(before.map(({ id }) => id));
  const guests = planned
    .filter(({ row }) => existing.has(row.id) || existing.has(row.seriesId ?? ""))
    .flatMap(({ guests }) => guests);

  if (guests.length === 0 || asked.response !== undefined) {
    return;
  }
  if (inGroup(yield* kindOf(threadId))) {
    return yield* new CantSchedule({
      why: "That event has guests, so only the owner can change it, from their own chat with you.",
    });
  }
  if (planned.some(({ calendar, row }) => existing.has(row.id) && calendar.id !== row.calendarId)) {
    return yield* new CantSchedule({
      why: "An event with guests can't move to another calendar from here, because they'd all be invited again.",
    });
  }
  if (asked.emailGuests === undefined) {
    return yield* new CantSchedule({
      why: `Nothing changed yet: ${namesOf(guests)} would be told. Ask the owner whether to email them about it, then do this again with email_guests.`,
    });
  }
});

const checkPossible = Effect.fnUntraced(function* (
  planned: ReadonlyArray<Planned>,
  where: Where,
  asked: Asked,
) {
  const services = yield* CalendarServices;
  const wanted = [
    ...((asked.addGuests ?? []).length > 0 ? ["invite anyone"] : []),
    ...(asked.videoCall === true ? ["make a video call link"] : []),
  ];
  const placed = planned.some(({ row }) => row.id === where.id || row.seriesId === where.id);

  if (wanted.length > 0 && !placed) {
    const names = services
      .values()
      .map(({ name }) => name)
      .toArray();

    return yield* new CantSchedule({
      why: `Lumkin's own calendar can't ${wanted.join(" or ")}, so nothing changed.${names.length === 0 ? "" : ` A calendar from ${names.join(" or ")} can. If the owner has one connected, use that calendar, and if not, offer connect.`} You can also save the event without that.`,
    });
  }
});

interface Accepted {
  readonly planned: Planned;
  readonly write: Write;
  readonly event: Option.Option<ServiceEvent>;
}

const settle = Effect.fnUntraced(function* (accepted: ReadonlyArray<Accepted>) {
  const sql = yield* SqlClient.SqlClient;

  for (const { planned, write, event } of accepted) {
    if (write.kind === "add" && Option.isSome(event)) {
      yield* sql`
        update calendar_events set external_id = ${event.value.externalId}
        where id = ${planned.row.id}
      `;
    }
    if (write.kind === "change" && planned.row.seriesId === null) {
      if (write.fields.starts !== undefined) {
        yield* sql`
          update calendar_events set external_id = null, etag = null
          where series_id = ${planned.row.id}
        `;
      } else if (write.fields.recurrence !== undefined) {
        yield* sql`delete from calendar_events where series_id = ${planned.row.id}`;
      }
    }
    if (Option.isSome(event)) {
      yield* keepChanges(planned.calendar.id, [event.value]);
    }
  }
});

const failing = (name: string, account: string, error: ServiceFailed, part: boolean) => {
  const changed = part ? "only part of it was changed" : "nothing changed";

  switch (error._tag) {
    case "CalendarServiceUnavailable":
      return `${name} didn't answer, so ${part ? changed : "it may not have changed"}. Check with calendar__list_events before trying again.`;
    case "CalendarServiceSignedOut":
      return `${name} no longer lets you into ${account}, so ${changed}. The owner can sign in again with settings__connect.`;
    case "CalendarServiceNotAllowed":
      return `The owner hasn't let you ${permissionWords[error.permission]} in ${account}, so ${changed}. ${howToAllow}`;
    case "CalendarServiceRefused":
      return `${name} didn't allow that, so ${changed}: ${error.why}`;
  }
};

const push = Effect.fnUntraced(function* (planned: ReadonlyArray<Planned>, asked: Asked) {
  const services = yield* CalendarServices;
  const accepted: Array<Accepted> = [];
  const ids = new Map<string, string>();

  for (const each of planned) {
    const { calendar, row } = each;
    const service = services.get(calendar.service);

    if (service === undefined) {
      return yield* new CantSchedule({ why: `The ${calendar.name} calendar isn't connected.` });
    }
    const write = each.write(ids.get(row.seriesId ?? ""));
    const tell = asked.emailGuests ?? (asked.addGuests ?? []).length > 0;
    const event = yield* service.write(calendar, write, asked.response !== undefined || tell).pipe(
      Effect.catchTags({
        CalendarServiceUnavailable: (error) => Effect.fail(error),
        CalendarServiceSignedOut: (error) => Effect.fail(error),
        CalendarServiceRefused: (error) => Effect.fail(error),
        CalendarServiceNotAllowed: (error) => Effect.fail(error),
      }),
      Effect.mapError((error): CantSchedule | ChangedMeanwhile =>
        error._tag === "CalendarChangedMeanwhile"
          ? error
          : new CantSchedule({
              why: failing(service.name, calendar.account, error, accepted.length > 0),
              unsure: error._tag === "CalendarServiceUnavailable" || accepted.length > 0,
            }),
      ),
    );

    if (write.kind === "add" && Option.isSome(event)) {
      ids.set(row.id, event.value.externalId);
    }
    accepted.push({ planned: each, write, event });
  }

  return accepted;
});

const saysTheSame = (one: ReadonlyArray<Row>, other: ReadonlyArray<Row>) => {
  const said = (rows: ReadonlyArray<Row>) =>
    rows
      .map((row) => JSON.stringify([fieldsOf(row), row.originalStart, row.status, row.deletedAt]))
      .toSorted()
      .join("\n");

  return said(one) === said(other);
};

const planning = <A extends Where, E, R>(
  threadId: string,
  ids: ReadonlyArray<string>,
  asked: Asked,
  change: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const planned = Effect.gen(function* () {
      const before = yield* rowsAbout(ids);
      const where = yield* change;
      const calendars = new Map((yield* copiedCalendars()).map((each) => [each.id, each]));
      const planned = planFor(before, yield* rowsAbout(ids), calendars, where, besidesOf(asked));

      yield* checkPossible(planned, where, asked);
      yield* checkGuests(threadId, planned, before, asked);

      return planned.length === 0 ? where : yield* new NotYet({ before, planned });
    });

    return yield* sql.withTransaction(planned).pipe(
      Effect.catchIf(
        (error): error is NotYet => error instanceof NotYet,
        (notYet) => Effect.succeed(notYet),
      ),
    );
  });

export const previewing = Effect.fnUntraced(function* <A extends Where, E, R>(
  threadId: string,
  ids: ReadonlyArray<string>,
  asked: Asked,
  change: Effect.Effect<A, E, R>,
) {
  const services = yield* CalendarServices;
  const plan = yield* planning(threadId, ids, asked, change);
  const planned = plan instanceof NotYet ? plan.planned : [];

  for (const { calendar } of planned) {
    const service = services.get(calendar.service);

    yield* (service?.allowed(calendar.account, "change_events") ?? Effect.void).pipe(
      Effect.mapError(
        (error) =>
          new CantSchedule({
            why: failing(service?.name ?? "", calendar.account, error, false),
          }),
      ),
    );
  }
  return planned;
});

const elsewhere = new CantSchedule({
  why: "That event was changed somewhere else a moment ago, so nothing was changed here. Look at it again with calendar__list_events, and check with the owner if it matters.",
});

export const editing = <A extends Where, E, R>(
  threadId: string,
  ids: ReadonlyArray<string>,
  asked: Asked,
  change: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { exclusively, catchUp } = yield* CalendarSync;
    const plan = planning(threadId, ids, asked, change);

    const pushed = Effect.fnUntraced(function* ({ planned }: NotYet) {
      const touched = new Set(planned.map(({ calendar }) => calendar.id));
      const check = Effect.forEach(
        touched,
        (id) =>
          Effect.ignore(catchUp(id), {
            log: "Warn",
            message: "Couldn't check a calendar after a change",
          }),
        { discard: true },
      );
      const accepted = yield* push(planned, asked).pipe(
        Effect.tapError(() => check),
        Effect.asSome,
        Effect.catchTag("CalendarChangedMeanwhile", () => Effect.succeedNone),
      );

      if (Option.isNone(accepted)) {
        return Option.none<A>();
      }
      const where = yield* sql.withTransaction(Effect.tap(change, () => settle(accepted.value)));

      yield* check;

      return Option.some(where);
    });

    const pushing = Effect.gen(function* () {
      const first = yield* plan;

      if (!(first instanceof NotYet)) {
        return first;
      }
      const done = yield* pushed(first);

      if (Option.isSome(done)) {
        return done.value;
      }
      const second = yield* plan;

      if (!(second instanceof NotYet)) {
        return second;
      }
      if (!saysTheSame(first.before, second.before)) {
        return yield* elsewhere;
      }

      return yield* Effect.flatMap(
        pushed(second),
        Option.match({ onNone: () => Effect.fail(elsewhere), onSome: Effect.succeed }),
      );
    });
    const planned = yield* plan;

    return planned instanceof NotYet ? yield* exclusively(pushing) : planned;
  });
