import { randomBytes, randomUUID } from "node:crypto";

import {
  Clock,
  Context,
  Data,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Queue,
  Ref,
  Schema,
  Semaphore,
  Stream,
} from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { addChangesByOthers } from "#arrivals/calendar.ts";
import { hashOf } from "#login/links.ts";
import { Member } from "#member/member.ts";
import { Updates } from "#updates.ts";
import {
  type Copied,
  copiedCalendars,
  copiedFrom,
  forgetCalendars,
  keepCalendars,
  keepChanges,
} from "./copies.ts";
import {
  type Account,
  type CalendarService,
  CalendarServices,
  type ServiceFailed,
  ServiceUnavailable,
} from "./services.ts";

const recent = Duration.minutes(1);
const waitsFor = Duration.seconds(10);
const whenWatched = Duration.hours(1);
const otherwise = Duration.minutes(5);
const renewAhead = Duration.days(1);

export class OutOfDate extends Data.Class<{
  readonly service: string;
  readonly account: string;
  readonly since: number | null;
  readonly because: ServiceFailed | null;
}> {}

const Channel = Schema.Struct({
  id: Schema.String,
  resourceId: Schema.String,
  tokenHash: Schema.String,
  expiresAt: Schema.Int,
  calendarId: Id,
});

const keyOf = ({ service, account }: Account) => `${service} ${account}`;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const services = yield* CalendarServices;
  const { send, listen } = yield* Updates;
  const { id: memberId } = yield* Member;
  const one = yield* Semaphore.make(1);
  const checked = yield* Ref.make<ReadonlyMap<string, number>>(new Map());
  const notices = yield* Queue.unbounded<string>();

  const inDatabase = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
    sql.withTransaction(effect).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.orDie);

  const channelsOf = (calendarId: string) =>
    SqlSchema.findAll({
      Request: Schema.Void,
      Result: Channel,
      execute: () => sql`
        select channel_id as id, resource_id as resourceId, token_hash as tokenHash,
          expires_at as expiresAt, calendar_id as calendarId
        from calendar_webhooks where calendar_id = ${calendarId} order by rowid
      `,
    })(undefined).pipe(Effect.orDie);

  const stopWatching = Effect.fnUntraced(function* (
    service: CalendarService,
    { id, account }: Copied,
    channels: ReadonlyArray<typeof Channel.Type>,
  ) {
    for (const channel of channels) {
      yield* Effect.ignore(service.unwatch(account, channel));
    }
    yield* inDatabase(sql`
      delete from calendar_webhooks where calendar_id = ${id}
        and ${sql.in(
          "channel_id",
          channels.map(({ id }) => id),
        )}
    `);
  });

  const watch = Effect.fnUntraced(function* (service: CalendarService, calendar: Copied) {
    const now = yield* Clock.currentTimeMillis;
    const channels = yield* channelsOf(calendar.id);

    if (channels.some(({ expiresAt }) => expiresAt > now + Duration.toMillis(renewAhead))) {
      return;
    }
    const id = randomUUID();
    const token = `${memberId}.${randomBytes(32).toString("base64url")}`;
    const watching = yield* service.watch(calendar, { id, token });

    if (Option.isNone(watching)) {
      return;
    }
    yield* inDatabase(
      sql`insert into calendar_webhooks ${sql.insert({
        id: randomUUID(),
        calendar_id: calendar.id,
        channel_id: id,
        resource_id: watching.value.resourceId,
        token_hash: hashOf(token),
        expires_at: watching.value.expiresAt,
        created_at: now,
      })}`,
    );
    if (channels.length > 0) {
      yield* stopWatching(service, calendar, channels);
    }
  });

  const copy = Effect.fn("calendar.copy")(function* (service: CalendarService, calendar: Copied) {
    const everything = () => service.changes(calendar, null);
    const { changed, bookmark, all } = yield* calendar.bookmark === null
      ? Effect.map(everything(), (changes) => ({ ...changes, all: true }))
      : service.changes(calendar, calendar.bookmark).pipe(
          Effect.map((changes) => ({ ...changes, all: false })),
          Effect.catchTag("CalendarBookmarkExpired", () =>
            Effect.map(everything(), (changes) => ({ ...changes, all: true })),
          ),
        );
    const now = yield* Clock.currentTimeMillis;

    yield* Effect.annotateCurrentSpan({ "calendar.changed": changed.length, "calendar.all": all });
    yield* inDatabase(
      Effect.gen(function* () {
        yield* keepChanges(calendar.id, changed, all);

        if (!all) {
          const today = DateTime.formatIsoDateUtc(
            DateTime.makeUnsafe(now - Duration.toMillis("1 day")),
          );

          yield* addChangesByOthers(calendar.id, calendar.account, now, today);
        }
        yield* sql`
          update calendars set sync_token = ${bookmark}, synced_at = ${now}
          where id = ${calendar.id}
        `;
      }),
    );
    if (changed.length > 0) {
      yield* send({ type: "calendar-changed" });
    }
  });

  const copying = (service: CalendarService, calendar: Copied) =>
    copy(service, calendar).pipe(
      Effect.catchTag("CalendarBookmarkExpired", () => Effect.fail(new ServiceUnavailable())),
    );

  const checkAccount = Effect.fn("calendar.checkAccount")(function* (
    service: CalendarService,
    account: string,
  ) {
    const from = { service: service.service, account };
    const listed = yield* service.calendars(account);
    const before = yield* inDatabase(copiedFrom(from));
    const calendars = yield* inDatabase(keepCalendars(from, listed));

    if (before.map(({ id }) => id).join() !== calendars.map(({ id }) => id).join()) {
      yield* send({ type: "calendar-changed" });
    }
    yield* Effect.forEach(
      calendars,
      (calendar) =>
        copying(service, calendar).pipe(
          Effect.catchTag("CalendarServiceRefused", ({ why }) =>
            Effect.logWarning(`${service.name} won't show one of the calendars: ${why}`),
          ),
        ),
      { discard: true },
    );
    const now = yield* Clock.currentTimeMillis;

    yield* Ref.update(checked, (before) => new Map([...before, [keyOf(from), now]]));
    yield* Effect.forEach(
      calendars,
      (calendar) =>
        watch(service, calendar).pipe(
          Effect.catch((error) =>
            Effect.logWarning(`${service.name} won't say when a calendar changes: ${error._tag}`),
          ),
        ),
      { discard: true },
    );
  });

  const accounts = Effect.gen(function* () {
    const all = yield* Effect.forEach(services.values(), (service) =>
      Effect.map(service.accounts, (accounts) => accounts.map((account) => ({ service, account }))),
    );

    return all.flat();
  });

  const checkUnlessRecent = Effect.fnUntraced(function* (
    service: CalendarService,
    account: string,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const last = (yield* Ref.get(checked)).get(keyOf({ service: service.service, account }));

    if (last === undefined || last <= now - Duration.toMillis(recent)) {
      yield* checkAccount(service, account);
    }
  });

  const latest = Effect.fn("calendar.latest")(function* () {
    const out = yield* Effect.forEach(
      yield* accounts,
      ({ service, account }) =>
        one.withPermit(checkUnlessRecent(service, account)).pipe(
          Effect.timeoutOption(waitsFor),
          Effect.map((done): ServiceFailed | null | undefined =>
            Option.isNone(done) ? null : undefined,
          ),
          Effect.catch((error) => Effect.succeed(error)),
          Effect.tap((because) =>
            because === undefined
              ? Effect.void
              : Effect.logWarning(
                  `Couldn't check a ${service.name} calendar: ${because?._tag ?? "no answer in time"}`,
                ),
          ),
          Effect.flatMap((because) =>
            because === undefined
              ? Effect.succeed([])
              : Effect.map(
                  inDatabase(copiedFrom({ service: service.service, account })),
                  (calendars) => {
                    const times = calendars.map(({ syncedAt }) => syncedAt);

                    return [
                      new OutOfDate({
                        service: service.name,
                        account,
                        because,
                        since:
                          times.length === 0
                            ? null
                            : times.reduce((least, time) =>
                                least === null || time === null ? null : Math.min(least, time),
                              ),
                      }),
                    ];
                  },
                ),
          ),
        ),
      { concurrency: "unbounded" },
    );

    return out.flat();
  });

  const catchUp = Effect.fn("calendar.catchUp")(function* (calendarId: string) {
    const calendar = (yield* inDatabase(copiedCalendars())).find(({ id }) => id === calendarId);
    const service = services.get(calendar?.service ?? "");

    if (calendar !== undefined && service !== undefined) {
      yield* copying(service, calendar);
    }
  });

  const interval = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Schema.Struct({ watched: Schema.Int }),
    execute: () => sql`select 1 as watched from calendar_webhooks limit 1`,
  })(undefined).pipe(
    Effect.orDie,
    Effect.map((found) => (Option.isSome(found) ? whenWatched : otherwise)),
  );

  const checkEverything = Effect.flatMap(accounts, (all) =>
    Effect.forEach(
      all,
      ({ service, account }) =>
        one.withPermit(checkUnlessRecent(service, account)).pipe(
          Effect.catchTag("CalendarServiceNotAllowed", () => Effect.void),
          Effect.catchCause((cause) =>
            Effect.logWarning(`Couldn't check a ${service.name} calendar`, cause),
          ),
        ),
      { discard: true },
    ),
  );

  if (services.size > 0) {
    const connections = yield* Queue.sliding<void>(1);

    yield* (yield* listen("calendar")).pipe(
      Stream.filter(({ type }) => type === "connections-changed"),
      Stream.runForEach(() => Queue.offer(connections, undefined)),
      Effect.forkScoped,
    );
    yield* checkEverything.pipe(
      Effect.andThen(interval),
      Effect.flatMap((wait) => Effect.raceFirst(Effect.sleep(wait), Queue.take(connections))),
      Effect.forever,
      Effect.forkScoped,
    );
    yield* Queue.take(notices).pipe(
      Effect.flatMap((calendarId) => one.withPermit(catchUp(calendarId))),
      Effect.catchCause((cause) =>
        Effect.logWarning("Couldn't check a calendar that changed", cause),
      ),
      Effect.forever,
      Effect.forkScoped,
    );
  }

  const release = Effect.fn("calendar.release")(function* (from: Account) {
    const service = services.get(from.service);

    if (service !== undefined) {
      for (const calendar of yield* inDatabase(copiedFrom(from))) {
        yield* stopWatching(service, calendar, yield* channelsOf(calendar.id));
      }
    }
  });

  const forget = Effect.fn("calendar.forget")(function* (from: Account) {
    yield* inDatabase(forgetCalendars(from));
    yield* Ref.update(
      checked,
      (before) => new Map([...before].filter(([key]) => key !== keyOf(from))),
    );
    yield* send({ type: "calendar-changed" });
    yield* send({ type: "automations-changed" });
  });

  return CalendarSync.of({
    latest: latest(),
    exclusively: (effect) => one.withPermit(effect),
    catchUp,
    noticed: Effect.fn("calendar.noticed")(function* (channelId, token) {
      const find = SqlSchema.findOneOption({
        Request: Schema.Void,
        Result: Channel,
        execute: () => sql`
          select channel_id as id, resource_id as resourceId, token_hash as tokenHash,
            expires_at as expiresAt, calendar_id as calendarId
          from calendar_webhooks where channel_id = ${channelId}
        `,
      });
      const channel = yield* Effect.orDie(find(undefined));

      if (Option.isNone(channel) || channel.value.tokenHash !== hashOf(token)) {
        return false;
      }
      yield* Queue.offer(notices, channel.value.calendarId);

      return true;
    }),
    release: (from) =>
      one.withPermit(release(from)).pipe(Effect.timeoutOption(waitsFor), Effect.asVoid),
    forget: (from) => one.withPermit(forget(from)),
  });
});

export class CalendarSync extends Context.Service<
  CalendarSync,
  {
    readonly latest: Effect.Effect<ReadonlyArray<OutOfDate>>;
    readonly exclusively: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    readonly catchUp: (calendarId: string) => Effect.Effect<void, ServiceFailed>;
    readonly noticed: (channelId: string, token: string) => Effect.Effect<boolean>;
    readonly release: (from: Account) => Effect.Effect<void>;
    readonly forget: (from: Account) => Effect.Effect<void>;
  }
>()("lumkin/CalendarSync") {
  static readonly layer = Layer.effect(CalendarSync, make);
}
