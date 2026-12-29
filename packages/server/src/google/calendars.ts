import { Duration, Effect, Option, Redacted, Result, Schedule, Schema } from "effect";
import {
  HttpClient,
  type HttpClientError,
  HttpClientRequest,
  type HttpClientResponse,
  HttpIncomingMessage,
} from "effect/http";

import {
  BookmarkExpired,
  type CalendarRef,
  type CalendarService,
  type Changed,
  ChangedMeanwhile,
  type Permission,
  ServiceNotAllowed,
  ServiceRefused,
  ServiceSignedOut,
  ServiceUnavailable,
  type Write,
} from "#calendar/services.ts";
import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { publicUrl } from "#login/public-url.ts";
import {
  attendeesWith,
  bodyOf,
  changedFrom,
  eventFields,
  GoogleEvent,
  idOf,
  videoCall,
} from "./events.ts";
import { calendarPermissions } from "./permissions.ts";

export const service = "google";
export const noticesPath = "/api/webhooks/google/calendar";

const answersWithin = Duration.seconds(15);

const Problem = Schema.Struct({
  error: Schema.Struct({
    message: Schema.optionalKey(Schema.String),
    errors: Schema.optionalKey(
      Schema.Array(Schema.Struct({ reason: Schema.optionalKey(Schema.String) })),
    ),
  }),
});

const Listed = Schema.Struct({
  id: Schema.String,
  summary: Schema.optionalKey(Schema.String),
  summaryOverride: Schema.optionalKey(Schema.String),
  accessRole: Schema.optionalKey(Schema.String),
  primary: Schema.optionalKey(Schema.Boolean),
  hidden: Schema.optionalKey(Schema.Boolean),
  deleted: Schema.optionalKey(Schema.Boolean),
});
const CalendarList = Schema.Struct({
  items: Schema.optionalKey(Schema.Array(Listed)),
  nextPageToken: Schema.optionalKey(Schema.String),
});

const Events = Schema.Struct({
  items: Schema.optionalKey(Schema.Array(GoogleEvent)),
  timeZone: Schema.optionalKey(Schema.String),
  nextPageToken: Schema.optionalKey(Schema.String),
  nextSyncToken: Schema.optionalKey(Schema.String),
});

const Watching = Schema.Struct({ resourceId: Schema.String, expiration: Schema.String });

const tooMany = new Set(["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded"]);

const whyNot = (reason: string, message: string) => {
  switch (reason) {
    case "accessNotConfigured":
      return "the Google Calendar API is off for the app Lumkin signs in with. Whoever set it up can turn it on at Google.";
    case "insufficientPermissions":
      return "it wasn't given access to the calendar. Ask them with settings__request_permission.";
    case "forbiddenForNonOrganizer":
      return "only whoever organises the event can change that.";
    default:
      return message || "it gave no reason.";
  }
};

const canEdit = new Set(["owner", "writer"]);

const tracedWithoutAddress = HttpClient.transform(
  (
    sent: Effect.Effect<HttpClientResponse.HttpClientResponse, HttpClientError.HttpClientError>,
    request,
  ) =>
    sent.pipe(
      Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
      Effect.result,
      Effect.tap((answer) =>
        Effect.annotateCurrentSpan(
          Result.isSuccess(answer)
            ? { "http.response.status_code": answer.success.status }
            : { "error.type": answer.failure.reason._tag },
        ),
      ),
      Effect.withSpan("google.request", {
        kind: "client",
        attributes: { "http.request.method": request.method },
      }),
      Effect.flatMap(Effect.fromResult),
    ),
);

export const googleCalendars = Effect.gen(function* () {
  const google = yield* Google;
  const { urls } = yield* GoogleSetup;
  const { origin, protocol } = yield* Effect.orDie(publicUrl);
  const client = (yield* HttpClient.HttpClient).pipe(
    tracedWithoutAddress,
    HttpClient.retryTransient({ times: 2, schedule: Schedule.exponential("300 millis") }),
  );

  const signedIn = (account: string) =>
    google.token(account).pipe(
      Effect.mapError(() => new ServiceUnavailable()),
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.fail(new ServiceSignedOut()),
          onSome: Effect.succeed,
        }),
      ),
    );

  const allowed = (account: string, permission: Permission) =>
    google.scopes(account).pipe(
      Effect.mapError(() => new ServiceUnavailable()),
      Effect.flatMap((scopes) =>
        calendarPermissions(scopes).includes(permission)
          ? Effect.void
          : new ServiceNotAllowed({ permission }),
      ),
    );

  const explain = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
    const { status } = response;

    if (status === 401) {
      return yield* new ServiceSignedOut();
    }
    if (status === 429 || status >= 500) {
      return yield* new ServiceUnavailable();
    }
    const said = yield* HttpIncomingMessage.schemaBodyJson(Problem)(response).pipe(Effect.option);
    const reason = Option.match(said, {
      onNone: () => "",
      onSome: ({ error }) => error.errors?.[0]?.reason ?? "",
    });
    const message = Option.match(said, {
      onNone: () => "",
      onSome: ({ error }) => error.message ?? "",
    });

    return yield* tooMany.has(reason)
      ? new ServiceUnavailable()
      : new ServiceRefused({ why: whyNot(reason, message) });
  });

  const ask = Effect.fn("google.calendar")(function* (
    account: string,
    request: HttpClientRequest.HttpClientRequest,
  ) {
    const token = yield* signedIn(account);

    return yield* client
      .execute(HttpClientRequest.bearerToken(request, Redacted.value(token)))
      .pipe(
        Effect.timeout(answersWithin),
        Effect.mapError(() => new ServiceUnavailable()),
      );
  });

  const ok = (response: HttpClientResponse.HttpClientResponse) =>
    response.status >= 200 && response.status < 300 ? Effect.succeed(response) : explain(response);

  const read =
    <A>(schema: Schema.Codec<A, unknown>) =>
    (response: HttpClientResponse.HttpClientResponse) =>
      HttpIncomingMessage.schemaBodyJson(schema)(response).pipe(
        Effect.tapError((error) =>
          Effect.logWarning(`Couldn't read what Google said: ${error._tag}`),
        ),
        Effect.mapError(() => new ServiceUnavailable()),
      );

  const at = ({ externalId }: Pick<CalendarRef, "externalId">, path: string) =>
    `${urls.calendar}/calendars/${encodeURIComponent(externalId)}/events${path}`;

  const calendars = Effect.fnUntraced(function* (account: string) {
    yield* allowed(account, "read_calendars");
    const all: Array<typeof Listed.Type> = [];
    let page: string | undefined;

    do {
      const { items = [], nextPageToken } = yield* ask(
        account,
        HttpClientRequest.get(`${urls.calendar}/users/me/calendarList`).pipe(
          HttpClientRequest.setUrlParams({
            maxResults: "250",
            ...(page === undefined ? {} : { pageToken: page }),
          }),
        ),
      ).pipe(Effect.flatMap(ok), Effect.flatMap(read(CalendarList)));

      all.push(...items);
      page = nextPageToken;
    } while (page !== undefined);

    return all
      .filter(({ hidden, deleted }) => !hidden && !deleted)
      .toSorted((a, b) => Number(b.primary ?? false) - Number(a.primary ?? false))
      .map(({ id, summary, summaryOverride, accessRole }) => ({
        externalId: id,
        name: summaryOverride ?? summary ?? id,
        canEdit: canEdit.has(accessRole ?? ""),
      }));
  });

  const changes = Effect.fnUntraced(function* (calendar: CalendarRef, bookmark: string | null) {
    yield* allowed(calendar.account, "read_calendars");
    const changed: Array<Changed> = [];
    let page: string | undefined;

    for (;;) {
      const response = yield* ask(
        calendar.account,
        HttpClientRequest.get(at(calendar, "")).pipe(
          HttpClientRequest.setUrlParams({
            maxResults: "2500",
            fields: `timeZone,nextPageToken,nextSyncToken,items(${eventFields})`,
            ...(bookmark === null ? {} : { syncToken: bookmark }),
            ...(page === undefined ? {} : { pageToken: page }),
          }),
        ),
      );

      if (response.status === 410) {
        return yield* new BookmarkExpired();
      }
      const {
        items = [],
        timeZone = "UTC",
        nextPageToken,
        nextSyncToken,
      } = yield* ok(response).pipe(Effect.flatMap(read(Events)));

      changed.push(
        ...items.flatMap((event) => {
          const change = changedFrom(event, timeZone);

          return change === undefined ? [] : [change];
        }),
      );
      if (nextPageToken === undefined) {
        return nextSyncToken === undefined
          ? yield* new ServiceUnavailable()
          : { changed, bookmark: nextSyncToken };
      }
      page = nextPageToken;
    }
  });

  const accepted = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
    if (response.status === 412) {
      return yield* new ChangedMeanwhile();
    }
    const change = changedFrom(yield* read(GoogleEvent)(yield* ok(response)), "UTC");

    return change?.kind === "kept" ? Option.some(change) : Option.none();
  });

  const write = Effect.fnUntraced(function* (calendar: CalendarRef, given: Write, tell: boolean) {
    yield* allowed(calendar.account, "change_events");
    const params = { sendUpdates: tell ? "all" : "none" };
    const send = (request: HttpClientRequest.HttpClientRequest, body: object) =>
      ask(
        calendar.account,
        request.pipe(
          HttpClientRequest.setUrlParams({ ...params, conferenceDataVersion: "1" }),
          HttpClientRequest.bodyJsonUnsafe(body),
        ),
      );
    const get = (id: string) =>
      ask(calendar.account, HttpClientRequest.get(at(calendar, `/${id}`)));

    if (given.kind === "add") {
      const { addGuests = [], videoCall: wanted } = given.besides;
      const first = given.id.replaceAll("-", "");

      for (let used = 0; ; used++) {
        const id = used === 0 ? first : `${first}${used}`;
        const made = yield* send(HttpClientRequest.post(at(calendar, "")), {
          id,
          ...bodyOf(given.fields),
          ...(addGuests.length === 0 ? {} : { attendees: attendeesWith([], { addGuests }) }),
          ...(wanted === true ? videoCall(true, id) : {}),
        });

        if (made.status !== 409) {
          return yield* accepted(made);
        }
        const kept = yield* accepted(yield* get(id));

        if (Option.isSome(kept)) {
          return kept;
        }
      }
    }
    const id = idOf(given.target);
    const matching = (request: HttpClientRequest.HttpClientRequest) =>
      given.target.etag === null
        ? request
        : HttpClientRequest.setHeader(request, "if-match", given.target.etag);

    if (given.kind === "remove") {
      const response = yield* ask(
        calendar.account,
        matching(HttpClientRequest.delete(at(calendar, `/${id}`))).pipe(
          HttpClientRequest.setUrlParams(params),
        ),
      );

      if (response.status === 412) {
        return yield* new ChangedMeanwhile();
      }
      if (response.status !== 404 && response.status !== 410) {
        yield* ok(response);
      }

      return Option.none();
    }
    const { besides, fields } = given;
    const people =
      besides.addGuests !== undefined ||
      besides.removeGuests !== undefined ||
      besides.response !== undefined;
    const attendees = people
      ? {
          attendees: attendeesWith(
            (yield* read(GoogleEvent)(yield* ok(yield* get(id)))).attendees ?? [],
            besides,
          ),
        }
      : {};

    return yield* accepted(
      yield* send(matching(HttpClientRequest.patch(at(calendar, `/${id}`))), {
        ...bodyOf(fields),
        ...attendees,
        ...(besides.videoCall === undefined ? {} : videoCall(besides.videoCall, id)),
      }),
    );
  });

  const unwatchable = new Set(["pushNotSupportedForRequestedResource"]);

  const watch = Effect.fnUntraced(function* (
    calendar: CalendarRef,
    channel: { readonly id: string; readonly token: string },
  ) {
    if (protocol !== "https:") {
      return Option.none();
    }
    const response = yield* ask(
      calendar.account,
      HttpClientRequest.post(at(calendar, "/watch")).pipe(
        HttpClientRequest.bodyJsonUnsafe({
          ...channel,
          type: "web_hook",
          address: `${origin}${noticesPath}`,
        }),
      ),
    );

    if (response.status === 400) {
      const reason = yield* read(Problem)(response).pipe(
        Effect.map(({ error }) => error.errors?.[0]?.reason ?? ""),
      );

      if (unwatchable.has(reason)) {
        return Option.none();
      }

      return yield* new ServiceRefused({ why: reason });
    }
    const { resourceId, expiration } = yield* ok(response).pipe(Effect.flatMap(read(Watching)));

    return Option.some({ resourceId, expiresAt: Number(expiration) });
  });

  return {
    service,
    name: "Google",
    accounts: Effect.orDie(google.accounts),
    mayChange: (account) => allowed(account, "change_events"),
    calendars,
    changes,
    write,
    watch,
    unwatch: (account, { id, resourceId }) =>
      ask(
        account,
        HttpClientRequest.post(`${urls.calendar}/channels/stop`).pipe(
          HttpClientRequest.bodyJsonUnsafe({ id, resourceId }),
        ),
      ).pipe(Effect.flatMap(ok), Effect.asVoid),
  } satisfies CalendarService;
});
