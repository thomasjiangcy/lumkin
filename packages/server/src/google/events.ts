import { Schema } from "effect";

import {
  type Besides,
  type Changed,
  type Fields,
  Response,
  type Target,
} from "#calendar/services.ts";
import { inZone, isDay, localTo, shown, type Times } from "#calendar/times.ts";
import { endingInUtc } from "#repeats.ts";

const text = Schema.optionalKey(Schema.String);

const When = Schema.Struct({ date: text, dateTime: text, timeZone: text });

export const Attendee = Schema.Struct({
  email: text,
  displayName: text,
  responseStatus: Schema.optionalKey(Response),
  self: Schema.optionalKey(Schema.Boolean),
  resource: Schema.optionalKey(Schema.Boolean),
});

export const GoogleEvent = Schema.Struct({
  id: Schema.String,
  status: Schema.optionalKey(Schema.Literals(["confirmed", "tentative", "cancelled"])),
  etag: text,
  iCalUID: text,
  summary: text,
  location: text,
  description: text,
  start: Schema.optionalKey(When),
  end: Schema.optionalKey(When),
  recurrence: Schema.optionalKey(Schema.Array(Schema.String)),
  recurringEventId: text,
  originalStartTime: Schema.optionalKey(When),
  transparency: text,
  visibility: text,
  attendees: Schema.optionalKey(Schema.Array(Attendee)),
  creator: Schema.optionalKey(Schema.Struct({ email: text })),
  hangoutLink: text,
  conferenceData: Schema.optionalKey(
    Schema.Struct({
      entryPoints: Schema.optionalKey(
        Schema.Array(Schema.Struct({ entryPointType: text, uri: text })),
      ),
    }),
  ),
});
export type GoogleEvent = typeof GoogleEvent.Type;

export const eventFields =
  "id,status,etag,iCalUID,summary,location,description,start,end,recurrence,recurringEventId,originalStartTime,transparency,visibility,attendees(email,displayName,responseStatus,self,resource),creator(email),hangoutLink,conferenceData(entryPoints(entryPointType,uri))";

const known = (zone: string | undefined) => {
  try {
    return zone === undefined ? undefined : Temporal.Now.zonedDateTimeISO(zone).timeZoneId && zone;
  } catch {
    return undefined;
  }
};

const instantOf = (time: string) => Temporal.Instant.from(time).epochMilliseconds;

const timesOf = (
  start: typeof When.Type,
  end: typeof When.Type,
  usualZone: string,
): Times | undefined => {
  if (start.date !== undefined) {
    return { starts: start.date, ends: end.date ?? start.date, timeZone: null };
  }
  if (start.dateTime === undefined) {
    return undefined;
  }
  const timeZone = known(start.timeZone) ?? known(usualZone) ?? "UTC";
  const local = (time: string) => shown(localTo(instantOf(time), timeZone));

  return {
    starts: local(start.dateTime),
    ends: local(end.dateTime ?? start.dateTime),
    timeZone,
  };
};

const visibilityOf = (given = "default") =>
  given === "default" || given === "public" ? given : "private";

export const changedFrom = (event: GoogleEvent, usualZone: string): Changed | undefined => {
  const { recurringEventId: series, originalStartTime: original, attendees = [] } = event;
  const originalStart =
    original?.date ?? (original?.dateTime === undefined ? undefined : instantOf(original.dateTime));
  const dateOf =
    series === undefined || originalStart === undefined ? null : { series, originalStart };

  if (event.status === "cancelled") {
    return { kind: "gone", externalId: event.id, dateOf };
  }
  const times =
    event.start === undefined ? undefined : timesOf(event.start, event.end ?? {}, usualZone);

  if (times === undefined) {
    return undefined;
  }
  const mine = attendees.find(({ self }) => self === true)?.responseStatus;

  return {
    kind: "kept",
    ...times,
    externalId: event.id,
    etag: event.etag ?? "",
    uid: event.iCalUID ?? event.id,
    title: event.summary ?? "",
    place: event.location ?? "",
    notes: event.description ?? "",
    recurrence: event.recurrence ?? [],
    status: event.status ?? "confirmed",
    busy: event.transparency !== "transparent" && mine !== "declined",
    visibility: visibilityOf(event.visibility),
    response: mine ?? null,
    guests: attendees
      .filter(({ self, resource, email }) => !self && !resource && email !== undefined)
      .map(({ email = "", displayName = "", responseStatus = "needsAction" }) => ({
        email,
        name: displayName,
        response: responseStatus,
      })),
    videoLink:
      event.hangoutLink ??
      event.conferenceData?.entryPoints?.find(({ entryPointType }) => entryPointType === "video")
        ?.uri ??
      "",
    creator: event.creator?.email ?? null,
    dateOf,
  };
};

const when = (time: string, timeZone: string | null) =>
  timeZone === null
    ? { date: time, dateTime: null, timeZone: null }
    : { date: null, dateTime: `${time}:00`, timeZone };

const given = <A, K extends string>(value: A | undefined, key: K, write: (value: A) => unknown) =>
  value === undefined ? {} : { [key]: write(value) };

const same = <A>(value: A) => value;

export const bodyOf = (fields: Partial<Fields>) => ({
  ...given(fields.title, "summary", same),
  ...given(fields.place, "location", same),
  ...given(fields.notes, "description", same),
  ...given(fields.busy, "transparency", (busy) => (busy ? "opaque" : "transparent")),
  ...given(fields.visibility, "visibility", same),
  ...given(fields.starts, "start", (starts) => when(starts, fields.timeZone ?? null)),
  ...given(fields.ends, "end", (ends) => when(ends, fields.timeZone ?? null)),
  ...given(fields.recurrence, "recurrence", (lines) =>
    lines.map((line) => endingInUtc(line, fields.timeZone ?? null)),
  ),
});

export const videoCall = (wanted: boolean, id: string) => ({
  conferenceData: wanted
    ? { createRequest: { requestId: id, conferenceSolutionKey: { type: "hangoutsMeet" } } }
    : null,
});

type Attending = typeof Attendee.Type;

export const attendeesWith = (
  attendees: ReadonlyArray<Attending>,
  { addGuests = [], removeGuests = [], response }: Besides,
) => {
  const removed = new Set(removeGuests.map((email) => email.toLowerCase()));
  const there = new Set(attendees.map(({ email = "" }) => email.toLowerCase()));

  return [
    ...attendees
      .filter(({ email = "", self }) => self === true || !removed.has(email.toLowerCase()))
      .map((attendee) =>
        attendee.self === true && response !== undefined
          ? { ...attendee, responseStatus: response }
          : attendee,
      ),
    ...addGuests
      .filter((email) => !there.has(email.toLowerCase()))
      .map((email): Attending => ({ email })),
  ];
};

export const idOf = ({ externalId, date }: Target) => {
  if (date === null) {
    return externalId;
  }
  const { originalStart, timeZone } = date;
  const on =
    timeZone === null || isDay(originalStart)
      ? originalStart
      : `${inZone({ starts: originalStart, ends: originalStart, timeZone }, "UTC").starts}:00Z`;

  return `${externalId}_${on.replaceAll(/[-:]/g, "")}`;
};
