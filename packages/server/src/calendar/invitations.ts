import { createHash } from "node:crypto";

import { Clock, Effect } from "effect";

import type { InvitationToSend, Invited } from "@lumkin/api/held.ts";
import type { Outcome } from "#held/actions.ts";
import { ownersZone } from "#settings.ts";
import { CantSchedule } from "./calendars.ts";
import {
  createEvent,
  type NewEvent,
  previewGuests,
  previewNew,
  updateEvent,
  type Which,
} from "./events.ts";
import { type Row, seriesOf } from "./rows.ts";
import { datesOf, type Series, timesOn } from "./series.ts";
import { dayBefore, localTo, shown } from "./times.ts";

type Invitation = typeof InvitationToSend.Type;
type Guest = typeof Invited.Type;

const mostCounted = 5000;
const datesNamed = 2;

const datesAfter = (series: Series, first: string) => {
  const ends = /(?:^|;)(?:COUNT|UNTIL)=/i.test(series.rule);
  const dates = datesOf(series, first)
    .drop(1)
    .take(ends ? mostCounted : datesNamed + 1)
    .toArray();
  const whole = ends && dates.length < mostCounted;

  return dates.length <= datesNamed + 1 && (whole || dates.length === 0)
    ? { nextDates: dates, lastDate: null, goesOn: false }
    : {
        nextDates: dates.slice(0, datesNamed),
        lastDate: whole ? (dates.at(-1) ?? null) : null,
        goesOn: !whole,
      };
};

const once = { nextDates: [], lastDate: null, goesOn: false };

const whenOf = (row: Row, now: number | null) => {
  const series = seriesOf(row);

  if (series === undefined) {
    return { starts: row.starts, ends: row.ends, timeZone: row.timeZone, repeats: null, ...once };
  }
  if (now === null) {
    return { ...timesOn(row, row.starts), repeats: series.rule, ...datesAfter(series, row.starts) };
  }
  const local = shown(localTo(now, row.timeZone ?? "UTC"));
  const [next = row.starts] = datesOf(
    series,
    row.timeZone === null ? local.slice(0, 10) : local,
  ).take(1);

  return { ...timesOn(row, next), repeats: series.rule, ...datesAfter(series, next) };
};

export const timesShown = Effect.fnUntraced(function* (row: Row, now: number | null) {
  const when = whenOf(row, now);

  return {
    ...when,
    abroad: when.timeZone !== null && when.timeZone !== (yield* ownersZone),
  };
});

const asShownOf = (row: Row) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        row.title,
        row.place,
        row.notes,
        row.starts,
        row.ends,
        row.timeZone,
        row.recurrence,
        row.videoLink,
        row.guests.map(({ email }) => email),
      ]),
    )
    .digest("hex");

const emailsOf = (guests: ReadonlyArray<Guest>) => guests.map(({ email }) => email);

const invitationIn = Effect.fnUntraced(function* (
  row: Row,
  { account, id: calendarId }: { readonly account: string; readonly id: string },
  guests: ReadonlyArray<Guest>,
  from: number | null,
) {
  return {
    kind: "invitation",
    account,
    calendarId,
    title: row.title,
    place: row.place,
    notes: row.notes,
    ...(yield* timesShown(row, from)),
    busy: row.busy,
    visibility: row.visibility,
    guests,
  } as const;
});

export const newInvitation = Effect.fn("calendar.newInvitation")(function* (
  threadId: string,
  given: NewEvent,
  guests: ReadonlyArray<Guest>,
  videoCall: boolean,
) {
  const [planned] = yield* previewNew(threadId, given, { addGuests: emailsOf(guests), videoCall });

  return planned === undefined
    ? yield* new CantSchedule({ why: "There's nothing to send." })
    : {
        ...(yield* invitationIn(planned.row, planned.calendar, guests, null)),
        event: null,
        videoCall,
        alsoTold: [],
      };
});

const planned = Effect.fnUntraced(function* (
  threadId: string,
  { id, ...chosen }: { readonly id: string; readonly on?: string; readonly which?: Which },
  guests: ReadonlyArray<Guest>,
) {
  const plans = yield* previewGuests(threadId, id, chosen, { addGuests: emailsOf(guests) });

  return (
    plans.find(({ row }) => row.id === id || row.seriesId === id) ??
    (yield* new CantSchedule({ why: "There's nothing to send." }))
  );
});

export const invitationTo = Effect.fn("calendar.invitationTo")(function* (
  threadId: string,
  chosen: { readonly id: string; readonly on?: string; readonly which?: Which },
  guests: ReadonlyArray<Guest>,
) {
  const { row, calendar, guests: already } = yield* planned(threadId, chosen, guests);
  const invited = new Set(already.map(({ email }) => email.toLowerCase()));
  const added = guests.filter(({ email }) => !invited.has(email.toLowerCase()));

  if (added.length === 0) {
    return yield* new CantSchedule({ why: "They're all invited already." });
  }
  const which = row.seriesId === null ? (row.recurrence.length === 0 ? null : "all") : "this";

  return {
    ...(yield* invitationIn(row, calendar, added, yield* Clock.currentTimeMillis)),
    event: {
      id: chosen.id,
      on: which === null ? null : (chosen.on ?? null),
      which,
      asShown: asShownOf(row),
    },
    videoCall: row.videoLink !== "",
    alsoTold: already.map(({ name, email }) => ({ name, email })),
  } as const;
});

const send = Effect.fnUntraced(function* (threadId: string, invitation: Invitation) {
  const { event, guests, starts, ends, timeZone, repeats, videoCall } = invitation;
  const inviting = { addGuests: emailsOf(guests), emailGuests: true };

  if (event === null) {
    const { title, place, notes, busy, visibility, calendarId } = invitation;

    return yield* createEvent(
      threadId,
      {
        title,
        place,
        notes,
        busy,
        visibility,
        calendarId,
        starts,
        ends: timeZone === null ? dayBefore(ends) : ends,
        ...(timeZone === null ? {} : { timeZone }),
        ...(repeats === null ? {} : { repeats }),
      },
      { ...inviting, ...(videoCall ? { videoCall } : {}) },
    );
  }
  const chosen = {
    ...(event.on === null ? {} : { on: event.on }),
    ...(event.which === null ? {} : { which: event.which }),
  };
  const { row } = yield* planned(threadId, { id: event.id, ...chosen }, guests);

  return asShownOf(row) === event.asShown
    ? yield* updateEvent(threadId, event.id, chosen, inviting)
    : yield* new CantSchedule({
        why: "The event has changed since the owner saw this card, so nobody was invited. Show them a new one.",
      });
});

export const sendInvitation = Effect.fn("calendar.sendInvitation")(
  (threadId: string, invitation: Invitation) =>
    send(threadId, invitation).pipe(
      Effect.as<Outcome>({ state: "done", link: undefined }),
      Effect.catch((error) =>
        error instanceof CantSchedule
          ? Effect.succeed<Outcome>({
              state: error.unsure === true ? "unsure" : "failed",
              problem: error.why,
            })
          : Effect.die(error),
      ),
    ),
);
