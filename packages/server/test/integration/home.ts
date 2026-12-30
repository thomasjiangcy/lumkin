import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  ConfigProvider,
  DateTime,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Schedule,
  Schema,
  type Scope,
} from "effect";

import { Draining, makeDraining } from "#draining.ts";
import { operatorId } from "#control/members.ts";
import { Lumkin } from "./local-workspaces.ts";
import { Control } from "#control/control.ts";
import { newSession } from "#login/sessions.ts";
import { afterFirstMessage } from "./after-first-message.ts";
import { freePort } from "../system/lumkin.ts";

export interface Person {
  readonly id: string;
  readonly word: string;
  readonly folder: string;
}

export interface Home {
  readonly root: string;
  readonly url: string;
  readonly origin?: string;
}

const configOf = ({ root, url, origin = url }: Home) =>
  ConfigProvider.layerAdd(
    ConfigProvider.fromUnknown({
      LUMKIN_DATA_DIR: root,
      LUMKIN_PORT: new URL(url).port,
      LUMKIN_URL: origin,
    }),
    { asPrimary: true },
  );

export const eventually = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.retry(Schedule.spaced(Duration.millis(50))),
    Effect.timeout(Duration.seconds(20)),
  );

export const savedBy = (folder: string): string =>
  readdirSync(folder, { recursive: true, encoding: "utf8" })
    .map((name) => join(folder, name))
    .filter((path) => statSync(path).isFile())
    .map((path) => readFileSync(path, "latin1"))
    .join("\n");

export const inControl = <A, E>(home: Home, effect: Effect.Effect<A, E, Control>) =>
  effect.pipe(Effect.provide(Layer.fresh(Control.layer).pipe(Layer.provide(configOf(home)))));

export const inFile = <A>(file: string, use: (database: DatabaseSync) => A) =>
  Effect.acquireUseRelease(
    Effect.sync(() => new DatabaseSync(file, { timeout: 5000 })),
    (database) => Effect.sync(() => use(database)),
    (database) => Effect.sync(() => database.close()),
  );

export const inDatabase = <A>({ folder }: Person, use: (database: DatabaseSync) => A) =>
  inFile(join(folder, "lumkin.db"), use);

export const inControlFile = <A>({ root }: Home, use: (database: DatabaseSync) => A) =>
  inFile(join(root, "control.db"), use);

export const zoneWhere = (hour: number) =>
  Effect.map(DateTime.now, (now) => {
    const behind = (DateTime.toPartsUtc(now).hour - hour + 24) % 24;

    return behind <= 12 ? `Etc/GMT+${behind}` : `Etc/GMT-${24 - behind}`;
  });

const Saved = Schema.fromJsonString(
  Schema.Struct({
    drawnAs: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
    content: Schema.optionalKey(Schema.Array(Schema.Struct({ text: Schema.String }))),
    result: Schema.optionalKey(Schema.String),
  }),
);

export const saidByItself = (person: Person, externalId: string | number) =>
  inDatabase(person, (database) =>
    database
      .prepare(
        `select data from events where thread_id = (
          select thread_id from external_threads where external_id = ?
        ) and type in ('sent', 'answered') order by seq`,
      )
      .all(String(externalId))
      .map(({ data }) => {
        const { drawnAs, content, result } = Schema.decodeUnknownSync(Saved)(data);

        return drawnAs ?? result ?? content?.map(({ text }) => text).join("");
      }),
  );

export const setTo = (person: Person, key: string, value: string) =>
  inDatabase(person, (database) =>
    database
      .prepare("insert or replace into settings (key, value, changed_at) values (?, ?, 0)")
      .run(key, JSON.stringify(value)),
  );

export const addMember = (home: Home, id: string) =>
  inControl(
    home,
    Effect.flatMap(
      Control,
      (control) => control`insert into members (id, created_at) values (${id}, 0)`,
    ),
  );

export const using = Effect.fnUntraced(function* (home: Home, person: Person) {
  const { url, origin = url } = home;
  const token = yield* inControl(home, newSession(person.id));
  const cookie = `__Host-lumkin_session=${token}`;
  const ask = (
    path: string,
    body?: unknown,
    as = cookie,
    method = body === undefined ? "GET" : "POST",
  ) =>
    Effect.promise(async () => {
      const response = await fetch(`${url}${path}`, {
        method,
        redirect: "manual",
        headers: { cookie: as, origin, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });

      return {
        status: response.status,
        text: await response.text(),
        location: response.headers.get("location"),
        cookie: (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "",
      };
    });

  const events = Effect.map(ask("/threads/main/events"), ({ text }) => {
    const thread = JSON.parse(text);

    return { ...thread, events: afterFirstMessage<any>(thread.events) };
  });

  return {
    ask,
    cookie,
    events,
    listen: Effect.gen(function* () {
      const stop = yield* Effect.acquireRelease(
        Effect.sync(() => new AbortController()),
        (stop) => Effect.sync(() => stop.abort()),
      );
      const response = yield* Effect.promise(() =>
        fetch(`${url}/updates`, { headers: { cookie }, signal: stop.signal }),
      );
      let heard = "";
      yield* Effect.promise(async () => {
        for await (const text of (response.body ?? new ReadableStream()).pipeThrough(
          new TextDecoderStream(),
        )) {
          heard += text;
        }
      }).pipe(Effect.ignoreCause, Effect.forkScoped);

      return () => heard;
    }),
    send: (text: string) => ask("/threads/main/messages", { content: [{ type: "text", text }] }),
    allow: Effect.flatMap(events, ({ asks }) =>
      ask(`/threads/main/asks/${asks.at(-1).toolCallId}/share`, {}),
    ),
    lastAnswer: inDatabase(person, (database) =>
      String(
        database
          .prepare(
            "select data ->> 'result' as result from events where type = 'answered' order by rowid desc",
          )
          .get()?.["result"],
      ),
    ),
    upload: (text: string) =>
      Effect.promise(async () => {
        const response = await fetch(`${url}/files`, {
          method: "POST",
          headers: { cookie, origin, "content-type": "text/plain" },
          body: text,
        });

        return JSON.parse(await response.text());
      }),
    settled: (turns: number) =>
      events.pipe(
        Effect.filterOrFail(
          ({ events, waiting }) =>
            waiting.length === 0 &&
            events.filter(({ type }: { type: string }) => type === "turn-finished").length >=
              turns &&
            events.at(-1)?.type === "turn-finished",
        ),
        eventually,
      ),
  };
});

export const second = "00000000-0000-4000-8000-000000000002";
export const third = "00000000-0000-4000-8000-000000000003";

export const newHomeAt = (origin?: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped();
    const url = `http://localhost:${yield* freePort}`;
    const home: Home = { root, url, ...(origin === undefined ? {} : { origin }) };
    const operator = yield* inControl(home, operatorId);
    const people: readonly [Person, Person] = [
      { id: operator, word: "apricot", folder: join(root, "people", operator) },
      { id: second, word: "walnut", folder: join(root, "people", second) },
    ];

    yield* addMember(home, second);

    return { home, people };
  }).pipe(Effect.provide(NodeServices.layer));

export const newHome = newHomeAt();

export const whileRunning = <A, E, R>(
  home: Home,
  effect: Effect.Effect<A, E, R>,
  lumkin: typeof Lumkin = Lumkin,
) =>
  Effect.andThen(Layer.build(Layer.fresh(lumkin).pipe(Layer.provide(configOf(home)))), effect).pipe(
    Effect.scoped,
  );

export const untilStopped = <A, E, R>(
  home: Home,
  effect: Effect.Effect<A, E, R>,
  lumkin?: typeof Lumkin,
) => {
  const draining = makeDraining();

  return whileRunning(home, Effect.tap(effect, draining.drain), lumkin).pipe(
    Effect.provideService(Draining, draining),
  );
};

export const twoPeople = <A, E>(
  test: (people: readonly [Person, Person], home: Home) => Effect.Effect<A, E, Scope.Scope>,
  lumkinAt: (home: Home) => typeof Lumkin = () => Lumkin,
  origin?: string,
) =>
  Effect.gen(function* () {
    const { home, people } = yield* newHomeAt(origin);

    return yield* whileRunning(home, test(people, home), lumkinAt(home));
  }).pipe(Effect.scoped);
