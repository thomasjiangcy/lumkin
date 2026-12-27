import { createServer, type IncomingMessage } from "node:http";

import { Effect, Schema } from "effect";

interface When {
  readonly date?: string | null;
  readonly dateTime?: string | null;
  readonly timeZone?: string | null;
}

interface Body {
  readonly [key: string]: unknown;
  readonly start?: When | undefined;
  readonly end?: When | undefined;
  readonly originalStartTime?: When | undefined;
  readonly status?: string;
  readonly etag?: string;
  readonly recurringEventId?: string;
  readonly recurrence?: ReadonlyArray<string>;
  readonly organizer?: { readonly email: string };
  readonly attendees?: ReadonlyArray<{ readonly [key: string]: unknown; readonly email: string }>;
}

type Known = Body & { readonly id: string };

export interface Calendar {
  readonly id: string;
  readonly summary: string;
  readonly accessRole: "owner" | "writer" | "reader";
  readonly primary?: boolean;
  hidden?: boolean;
}

export interface Channel {
  readonly id: string;
  readonly token: string;
  readonly address: string;
  readonly calendar: string;
  readonly resourceId: string;
}

interface Kept {
  readonly body: Known;
  readonly changed: number;
}

const UserInfo = Schema.Struct({ email: Schema.String });

const bodyOf = async (request: IncomingMessage) => {
  let body = "";
  for await (const part of request) {
    body += String(part);
  }

  return body === "" ? {} : JSON.parse(body);
};

const merged = (before: Body, changes: Body): Body =>
  JSON.parse(
    JSON.stringify({ ...before, ...changes }, (_, value: unknown) =>
      value === null ? undefined : value,
    ),
  );

const digits = (time: string) => time.replaceAll(/[-:]/g, "").replace(/\.\d+/, "");

const instantOf = ({ dateTime, timeZone }: When = {}) =>
  /(Z|[+-]\d\d:\d\d)$/.test(dateTime ?? "")
    ? Temporal.Instant.from(dateTime ?? "")
    : Temporal.PlainDateTime.from(dateTime ?? "")
        .toZonedDateTime(timeZone ?? "UTC")
        .toInstant();

const withOffset = (when: When): When => {
  if (typeof when.dateTime !== "string") {
    return when;
  }
  const timeZone = when.timeZone ?? "UTC";

  return {
    dateTime: instantOf(when)
      .toZonedDateTimeISO(timeZone)
      .toString({ timeZoneName: "never", smallestUnit: "second" }),
    timeZone,
  };
};

export const startGoogleCalendar = (googleUrl: string) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<GoogleCalendarApi>((started) => {
          const api = new GoogleCalendarApi(googleUrl);
          const http = createServer((request, response) => {
            void api.answer(request).then(({ status, body }) => {
              response.writeHead(status, { "content-type": "application/json" });
              response.end(body === undefined ? undefined : JSON.stringify(body));
            });
          });

          http.listen(0, "127.0.0.1", () => {
            const address = http.address();

            api.url = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
            api.close = () => {
              http.closeAllConnections();
              http.close();
            };
            started(api);
          });
        }),
    ),
    (api) => Effect.sync(() => api.close()),
  );

const no = (status: number, reason: string, message = reason) => ({
  status,
  body: { error: { code: status, message, errors: [{ reason }] } },
});

export class GoogleCalendarApi {
  url = "";
  close: () => void = () => undefined;
  status = 200;
  oldest = 0;
  pageSize = 2;
  readonly channels: Array<Channel> = [];
  readonly stopped: Array<string> = [];
  readonly asked: Array<string> = [];
  readonly bodies: Array<Body> = [];
  private readonly people = new Map<string, string>();
  private readonly calendars = new Map<string, Array<Calendar>>();
  private readonly events = new Map<string, Map<string, Kept>>();
  private count = 0;

  private readonly googleUrl: string;

  constructor(googleUrl: string) {
    this.googleUrl = googleUrl;
  }

  has(account: string, calendars: ReadonlyArray<Calendar>) {
    this.calendars.set(account, [...calendars]);
  }

  forgetBookmarks() {
    this.oldest = this.count + 1;
    this.count += 1;
  }

  in(calendar: string) {
    const found = this.events.get(calendar) ?? new Map<string, Kept>();
    this.events.set(calendar, found);

    return found;
  }

  event(calendar: string, id: string) {
    return this.in(calendar).get(id)?.body;
  }

  live(calendar: string) {
    return [...this.in(calendar).values()]
      .map(({ body }) => body)
      .filter(({ status }) => status !== "cancelled");
  }

  put(calendar: string, given: Known) {
    this.count += 1;
    const body = {
      status: "confirmed",
      iCalUID: `${given.recurringEventId ?? given.id}@google.com`,
      ...given,
      ...(given.start === undefined ? {} : { start: withOffset(given.start) }),
      ...(given.end === undefined ? {} : { end: withOffset(given.end) }),
      ...(given.originalStartTime === undefined
        ? {}
        : { originalStartTime: withOffset(given.originalStartTime) }),
      etag: `"${this.count}"`,
    };
    this.in(calendar).set(given.id, { body, changed: this.count });

    return body;
  }

  private dates(calendar: string, id: string) {
    return [...this.in(calendar).values()].filter(({ body }) => body.recurringEventId === id);
  }

  change(calendar: string, id: string, changes: Body) {
    const before = this.found(calendar, id);

    if (before === undefined) {
      throw new Error(`There's no ${id}`);
    }
    const after = this.put(calendar, { ...merged(before, changes), id });
    const lines = merged(before, changes).recurrence;
    const until = /UNTIL=(\d{8})/.exec(lines?.[0] ?? "")?.[1] ?? "99999999";

    const ofTheSeries = "visibility" in changes ? { visibility: changes["visibility"] } : {};

    for (const { body } of this.dates(calendar, id)) {
      if ("start" in changes) {
        this.in(calendar).delete(body.id);
      } else {
        const kept = body.id.slice(id.length + 1, id.length + 9) <= until;

        this.put(calendar, kept ? { ...body, ...ofTheSeries } : this.cancelled(body));
      }
    }

    return after;
  }

  private cancelled(body: Known) {
    return {
      id: body.id,
      status: "cancelled",
      ...(body.recurringEventId === undefined
        ? {}
        : {
            recurringEventId: body.recurringEventId,
            originalStartTime: body.originalStartTime,
          }),
    };
  }

  remove(calendar: string, id: string) {
    const before = this.found(calendar, id);

    if (before !== undefined) {
      this.put(calendar, this.cancelled(before));
      for (const { body } of this.dates(calendar, id)) {
        this.put(calendar, this.cancelled(body));
      }
    }
  }

  private found(calendar: string, id: string): Known | undefined {
    const kept = this.event(calendar, id);
    const [, seriesId = "", on = ""] = /^(.+)_(\d{8}(?:T\d{6}Z)?)$/.exec(id) ?? [];
    const series = this.event(calendar, seriesId);

    if (kept !== undefined || series === undefined || series.status === "cancelled") {
      return kept;
    }
    const allDay = on.length === 8;
    const iso = allDay
      ? `${on.slice(0, 4)}-${on.slice(4, 6)}-${on.slice(6)}`
      : `${on.slice(0, 4)}-${on.slice(4, 6)}-${on.slice(6, 8)}T${on.slice(9, 11)}:${on.slice(11, 13)}:00Z`;
    const zone = series.start?.timeZone ?? "UTC";
    const start = allDay ? { date: iso } : withOffset({ dateTime: iso, timeZone: zone });
    const lasts = allDay
      ? undefined
      : instantOf(series.end).epochMilliseconds - instantOf(series.start).epochMilliseconds;
    const end = allDay
      ? {
          date: Temporal.PlainDate.from(iso)
            .add(Temporal.PlainDate.from(series.start?.date ?? iso).until(series.end?.date ?? iso))
            .toString(),
        }
      : withOffset({
          dateTime: Temporal.Instant.from(iso)
            .add({ milliseconds: lasts ?? 0 })
            .toString(),
          timeZone: zone,
        });
    const { recurrence: _, ...rest } = series;

    return { ...rest, id, recurringEventId: seriesId, originalStartTime: start, start, end };
  }

  private async whose(request: IncomingMessage) {
    const authorization = request.headers.authorization ?? "";
    const known = this.people.get(authorization);

    if (known !== undefined) {
      return known;
    }
    const response = await fetch(`${this.googleUrl}/oauth2/v2/userinfo`, {
      headers: { authorization },
    });

    if (!response.ok) {
      return undefined;
    }
    const { email } = Schema.decodeUnknownSync(UserInfo)(await response.json());
    this.people.set(authorization, email);

    return email;
  }

  async answer(request: IncomingMessage): Promise<{ status: number; body?: unknown }> {
    const url = new URL(request.url ?? "", "http://google");
    const body: Body = await bodyOf(request);
    const method = request.method ?? "GET";
    const account = await this.whose(request);

    if (this.status !== 200) {
      return no(this.status, "backendError");
    }
    if (account === undefined) {
      return no(401, "authError");
    }
    const [, , calendarId = "", kind = "", eventId] = url.pathname
      .split("/")
      .map((part) => decodeURIComponent(part));

    if (url.pathname === "/users/me/calendarList") {
      return { status: 200, body: { items: this.calendars.get(account) ?? [] } };
    }
    if (url.pathname === "/channels/stop") {
      this.stopped.push(String(body["id"]));

      return { status: 204 };
    }
    const calendar = this.calendars.get(account)?.find(({ id }) => id === calendarId);

    if (calendar === undefined || kind !== "events") {
      return no(404, "notFound", "Not Found");
    }
    const told = url.searchParams.get("sendUpdates");

    if (method !== "GET") {
      this.asked.push(
        `${method} ${eventId ?? ""}${told === null ? "" : ` telling ${told}`}`.replace("  ", " "),
      );
      this.bodies.push(body);
    }
    if (eventId === "watch") {
      if (calendar.accessRole === "reader") {
        return no(400, "pushNotSupportedForRequestedResource");
      }
      const channel = {
        id: String(body["id"]),
        token: String(body["token"]),
        address: String(body["address"]),
        calendar: calendarId,
        resourceId: `resource-${calendarId}`,
      };
      this.channels.push(channel);

      return {
        status: 200,
        body: { resourceId: channel.resourceId, expiration: String(this.expires) },
      };
    }
    if (method === "GET" && eventId === undefined) {
      return this.list(calendarId, url.searchParams);
    }
    if (method !== "GET" && calendar.accessRole === "reader") {
      return no(403, "forbidden", "You need to have writer access to this calendar.");
    }
    if (method === "POST") {
      const id = String(body["id"]);

      return this.event(calendarId, id) !== undefined
        ? no(409, "duplicate")
        : { status: 200, body: this.put(calendarId, { ...this.completed(account, body), id }) };
    }
    const id = eventId ?? "";
    const before = this.found(calendarId, id);

    if (before === undefined) {
      return no(404, "notFound", "Not Found");
    }
    if (method === "GET") {
      return { status: 200, body: before };
    }
    const matching = request.headers["if-match"];

    if (matching !== undefined && matching !== before.etag) {
      return no(412, "conditionNotMet");
    }
    if (method === "DELETE") {
      if (before.status === "cancelled") {
        return no(410, "deleted");
      }
      this.remove(calendarId, id);

      return { status: 204 };
    }
    const organizer = before.organizer;

    if (
      organizer !== undefined &&
      organizer.email !== account &&
      Object.keys(body).some((key) => key !== "attendees")
    ) {
      return no(
        403,
        "forbiddenForNonOrganizer",
        "Shared properties can only be changed by the organizer.",
      );
    }

    return { status: 200, body: this.change(calendarId, id, this.completed(account, body)) };
  }

  expires = Temporal.Instant.from("2100-01-01T00:00:00Z").epochMilliseconds;

  private completed(account: string, body: Body): Body {
    const { conferenceData: conference, ...rest } = body;
    const attendees = body.attendees;

    return {
      ...rest,
      ...(conference === undefined
        ? {}
        : { hangoutLink: conference === null ? null : "https://meet.google.com/abc-defg-hij" }),
      ...(attendees === undefined
        ? {}
        : {
            attendees: attendees.map((each) => ({
              responseStatus: "needsAction",
              ...each,
              ...(each.email === account ? { self: true } : {}),
            })),
          }),
    };
  }

  private list(calendar: string, params: URLSearchParams) {
    const token = params.get("syncToken");
    const since = token === null ? 0 : Number(token.replace("bookmark-", ""));

    if (token !== null && (!token.startsWith("bookmark-") || since < this.oldest)) {
      return no(410, "fullSyncRequired");
    }
    const found = [...this.in(calendar).values()]
      .filter(({ body, changed }) =>
        token === null
          ? body.status !== "cancelled" || body.recurringEventId !== undefined
          : changed > since,
      )
      .toSorted((a, b) => a.changed - b.changed)
      .map(({ body }) => body);
    const from = Number(params.get("pageToken") ?? 0);
    const next = from + this.pageSize;

    return {
      status: 200,
      body: {
        timeZone: "Asia/Tokyo",
        items: found.slice(from, next),
        ...(next < found.length
          ? { nextPageToken: String(next) }
          : { nextSyncToken: `bookmark-${this.count}` }),
      },
    };
  }
}

export const dateId = (series: string, start: string) => `${series}_${digits(start)}`;
