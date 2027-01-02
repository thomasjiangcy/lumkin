import { randomUUID } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { DateTime, Duration, Effect, Layer, Option, Redacted, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { collectOnce, nextCheck } from "#arrivals/collect.ts";
import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { Models } from "#model/models.ts";
import { guessTimeZone } from "#settings.ts";
import {
  client,
  consent,
  googleSetupAt,
  type Seeded,
  startGoogleApi,
} from "./connections/google-api.ts";
import { calls, emulatedModel, setRules, startEmulator } from "./emulator.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toListeners } from "#updates.ts";
import { logged } from "./logged.ts";
import { main, NewDatabase, owner, Servers } from "./new-database.ts";

const returnAddress = "http://localhost/connections/google/finish";
const ana = "ana@example.com";
const bo = "bo@example.com";

const at = (iso: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(iso));

const received = (id: string, date: string, more: Partial<Seeded> = {}): Seeded => ({
  user_email: ana,
  id,
  thread_id: `thread-${id}`,
  from: "Cy Tan <cy@example.com>",
  to: ana,
  subject: id,
  body_text: `About ${id}.`,
  date,
  label_ids: ["INBOX", "UNREAD"],
  ...more,
});

const mail = [
  received("before", "2026-12-20T08:00:00Z"),
  received("lease", "2026-12-20T10:05:00Z"),
  received("sale", "2026-12-20T10:06:00Z", { from: "Shop <shop@example.com>" }),
  received("near", "2026-12-20T10:06:30Z", { from: "Joanna <joana@example.com>" }),
  received("sent", "2026-12-20T10:07:00Z", { from: `Ana <${ana}>`, to: bo }),
  received("archived", "2026-12-20T10:08:00Z", { label_ids: [] }),
  received("theirs", "2026-12-20T10:09:00Z", { user_email: bo, to: bo }),
  received("lease-reply", "2026-12-20T10:20:00Z", { thread_id: "thread-lease" }),
];

const signInAs = Effect.fnUntraced(function* (email: string, refused?: RegExp) {
  const { signIn, finish } = yield* Google;

  yield* finish(yield* consent((yield* signIn(returnAddress)).url, email, refused && { refused }));
});

const modelsAt = (small: string, main: string) =>
  Layer.succeed(Models, {
    current: Effect.succeed(
      Option.some({
        provider: "openai_api" as const,
        name: "test",
        effort: undefined,
        layer: emulatedModel(main),
        small: emulatedModel(small),
      }),
    ),
    strongest: Effect.succeedNone,
    chosen: () => Effect.succeedNone,
    check: () => Effect.void,
    listOf: () => Effect.succeedNone,
  });

const kept = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql`
    select account, external_id as thread, sorted_as as sorted from arrivals
    order by arrived_at, rowid
  `;
});

const sorts = (sorted: ReadonlyArray<{ readonly id: number; readonly as: string }>) => ({
  id: randomUUID(),
  match: {},
  reply: [{ type: "object", value: { sorted } }],
});

const Asked = Schema.Array(
  Schema.Struct({
    messages: Schema.Array(
      Schema.Struct({ parts: Schema.Array(Schema.Struct({ text: Schema.String })) }),
    ),
  }),
);

const asked = (url: string) =>
  Effect.flatMap(calls(url), Schema.decodeUnknownEffect(Asked)).pipe(
    Effect.map((all) => all.map(({ messages }) => messages.at(-1)?.parts[0]?.text ?? "")),
  );

const withMail = <A, E, R>(test: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { url } = yield* startGoogleApi(returnAddress, mail);

    return yield* Effect.gen(function* () {
      yield* TestClock.setTime(at("2026-12-20T10:00:00Z"));
      yield* guessTimeZone("Asia/Tokyo");
      yield* Effect.flatMap(GoogleSetup, ({ saveClient }) =>
        saveClient({ clientId: client.clientId, secret: Redacted.make(client.secret) }),
      );

      return yield* test;
    }).pipe(
      Effect.provide(
        Servers.pipe(
          Layer.provideMerge(
            Layer.fresh(Google.layer).pipe(Layer.provideMerge(googleSetupAt(url))),
          ),
          Layer.provideMerge(Layer.mergeAll(NewDatabase, toListeners, inProcess)),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer()));

it.live("collects only email that comes in from others from now on, once, and sorts it", () =>
  withMail(
    Effect.gen(function* () {
      const { url } = yield* startEmulator([]);
      const collect = collectOnce().pipe(Effect.provide(modelsAt(url, url)));
      yield* signInAs(ana);
      yield* signInAs(bo, /gmail/);

      yield* collect;
      expect(yield* kept).toEqual([]);
      expect(yield* calls(url)).toEqual([]);

      yield* setRules(url, [sorts([{ id: 1, as: "noise" }])]);
      yield* TestClock.adjust("15 minutes");
      yield* collect;
      yield* collect;

      expect(yield* kept).toEqual([
        { account: ana, thread: "thread-sale", sorted: "noise" },
        { account: ana, thread: "thread-near", sorted: "later" },
        { account: ana, thread: "thread-lease", sorted: "later" },
      ]);
      const [message, ...others] = yield* asked(url);
      expect(others).toEqual([]);
      expect(message).toContain("It's 2026-12-20 19:15 in Asia/Tokyo.");
      expect(message).toContain(
        `{"id":1,"source":"email","account":"${ana}","from":"Shop <shop@example.com>","at":"2026-12-20 19:06","title":"sale","text":"About sale."}`,
      );
    }),
  ),
);

it.live("sorts by what they've been talking about for the last day", () =>
  withMail(
    Effect.gen(function* () {
      const { url } = yield* startEmulator([sorts([{ id: 1, as: "soon" }])]);
      const collect = collectOnce().pipe(Effect.provide(modelsAt(url, url)));
      const says = Effect.fnUntraced(function* (text: string, time: string) {
        const input = {
          queueId: randomUUID(),
          authorId: owner,
          receivedAt: at(time),
          content: [{ type: "text", text }],
        };
        yield* logged(main, "input", input, at(time));
        yield* logged(main, "turn-finished", { reason: "done" }, at(time));
      });
      yield* signInAs(ana);
      yield* collect;

      yield* says("Which boots are warm?", "2026-12-19T10:00:00Z");
      yield* says("I've just written to Cy about the lease.", "2026-12-20T10:01:00Z");
      yield* TestClock.adjust("15 minutes");
      yield* collect;

      const [message] = yield* asked(url);
      expect(message).toContain("I've just written to Cy about the lease.");
      expect(message).not.toContain("Which boots are warm?");
    }),
  ),
);

it.live("asks the usual model when the small one can't answer, and keeps what neither could", () =>
  withMail(
    Effect.gen(function* () {
      const { url } = yield* startEmulator([]);
      const nowhere = "http://127.0.0.1:9";
      yield* signInAs(ana);
      yield* collectOnce().pipe(Effect.provide(modelsAt(nowhere, nowhere)));
      yield* TestClock.adjust("15 minutes");

      yield* Effect.exit(collectOnce().pipe(Effect.provide(modelsAt(nowhere, nowhere))));
      expect((yield* kept).map(({ sorted }) => sorted)).toEqual([null, null, null]);

      yield* setRules(url, [sorts([{ id: 1, as: "soon" }])]);
      yield* collectOnce().pipe(Effect.provide(modelsAt(nowhere, url)));
      expect((yield* kept).map(({ sorted }) => sorted)).toEqual(["soon", "later", "later"]);
    }),
  ),
);

it.live("counts what couldn't be sorted for hours as something for later", () =>
  withMail(
    Effect.gen(function* () {
      const nowhere = "http://127.0.0.1:9";
      const collect = Effect.exit(collectOnce().pipe(Effect.provide(modelsAt(nowhere, nowhere))));
      yield* signInAs(ana);
      yield* collect;
      yield* TestClock.adjust("15 minutes");
      yield* collect;
      yield* TestClock.adjust("7 hours");
      yield* collect;

      expect((yield* kept).filter(({ sorted }) => sorted === "later")).toHaveLength(3);
    }),
  ),
);

it.live("collects nothing while the owner has it off, and starts afresh when it's on again", () =>
  withMail(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { url } = yield* startEmulator([]);
      const collect = collectOnce().pipe(Effect.provide(modelsAt(url, url)));
      const set = (value: string) => sql`
        insert into settings (key, value, changed_at) values ('schedule.unasked', ${value}, 0)
        on conflict (key) do update set value = excluded.value
      `;
      yield* signInAs(ana);
      yield* collect;

      yield* set("false");
      yield* TestClock.adjust("15 minutes");
      yield* collect;
      yield* set("true");
      yield* collect;
      expect(yield* kept).toEqual([]);

      yield* setRules(url, [sorts([])]);
      yield* TestClock.adjust("15 minutes");
      yield* collect;
      expect((yield* kept).map(({ thread }) => thread)).toEqual(["thread-lease"]);
    }),
  ),
);

it.live("forgets an account's email once it can't be read any more", () =>
  withMail(
    Effect.gen(function* () {
      const { url } = yield* startEmulator([sorts([])]);
      const collect = collectOnce().pipe(Effect.provide(modelsAt(url, url)));
      yield* signInAs(ana);
      yield* collect;
      yield* TestClock.adjust("15 minutes");
      yield* collect;
      expect(yield* kept).toHaveLength(3);

      yield* signInAs(ana, /gmail/);
      yield* collect;
      expect(yield* kept).toEqual([]);
    }),
  ),
);

it("looks every 15 minutes in the day where the owner is, and every hour at night", () => {
  const minutes = (iso: string) => Duration.toMinutes(nextCheck(at(iso), "Asia/Tokyo"));

  expect(minutes("2026-12-20T21:59:00Z")).toBe(60);
  expect(minutes("2026-12-20T22:00:00Z")).toBe(15);
  expect(minutes("2026-12-20T13:59:00Z")).toBe(15);
  expect(minutes("2026-12-20T14:00:00Z")).toBe(60);
});
