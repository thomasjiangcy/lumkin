import { Clock, Effect, Option } from "effect";

import type { WordsToShare } from "@lumkin/api/held.ts";
import { calendarsIn, showCalendar } from "#calendar/calendars.ts";
import { showEvent } from "#calendar/event-access.ts";
import { seesEvent } from "#calendar/events.ts";
import { timesShown } from "#calendar/invitations.ts";
import { rowsAbout } from "#calendar/rows.ts";
import { noteWithId, seesNote, showNote } from "#notes/access.ts";
import type { Source } from "./sources.ts";

type Share = typeof WordsToShare.Type;

const rowOf = (id: string) =>
  Effect.map(rowsAbout([id]), (rows) => rows.find((row) => row.id === id));

export const recordOf = Effect.fn("sharing.recordOf")(function* (
  threadId: string,
  [source, ...others]: ReadonlyArray<Source>,
) {
  if (source === undefined || others.length > 0 || source.kind === "email") {
    return null;
  }
  if (source.kind === "note") {
    return Option.match(yield* noteWithId(source.id), {
      onNone: () => null,
      onSome: ({ text }) => ({ kind: "note", text }) as const,
    });
  }
  const row = yield* rowOf(source.id);

  if (row === undefined) {
    return null;
  }
  const { starts, ends, timeZone, abroad, nextDates, lastDate, goesOn } = yield* timesShown(
    row,
    yield* Clock.currentTimeMillis,
  );
  const calendar = (yield* calendarsIn(threadId)).find(({ id }) => id === row.calendarId);

  return {
    kind: "event",
    title: row.title,
    place: row.place,
    notes: row.notes,
    starts,
    ends,
    timeZone,
    abroad,
    nextDates,
    lastDate,
    goesOn,
    calendar:
      calendar === undefined || row.visibility === "private"
        ? null
        : { id: calendar.id, name: calendar.name },
  } as const;
});

export const canUse = (groupThreadId: string, { kind, id }: Source) => {
  switch (kind) {
    case "note":
      return seesNote(groupThreadId, id);
    case "event":
      return seesEvent(groupThreadId, id);
    case "email":
      return Effect.succeed(false);
  }
};

export const alwaysAllow = Effect.fn("sharing.alwaysAllow")(function* (
  { group, from: [source], record }: Share,
  answer: string,
) {
  if (source === undefined || record === null) {
    return false;
  }
  if (answer === "calendar") {
    const row = yield* rowOf(source.id);

    if (record.kind !== "event" || record.calendar === null) {
      return false;
    }
    if (row?.calendarId !== record.calendar.id || row.visibility === "private") {
      return false;
    }
    yield* showCalendar(record.calendar.id, group.threadId);
  } else if (record.kind === "event") {
    yield* showEvent(source.id, group.threadId);
  } else {
    yield* showNote(source.id, group.threadId);
  }
  return true;
});
