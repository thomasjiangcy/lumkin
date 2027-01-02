import { randomBytes } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Clock, Effect, Layer, Option, type Scope } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import { afterAll, beforeAll } from "vitest";

import { seal } from "../../../relay/src/envelope.ts";
import { runningRelay } from "../../../relay/test/running-relay.ts";
import { PushRelay } from "#connections/push-relay.ts";
import { linkAccount } from "#control/linked.ts";
import { keepPushDevice, pushDeviceMissed, pushDevicesOf } from "#control/push-devices.ts";
import { threadFor } from "#external/threads.ts";
import { newUnconfirmedSession } from "#login/new-sign-ins.ts";
import { newSession } from "#login/sessions.ts";
import { Member } from "#member/member.ts";
import { notificationsConnector } from "#notifications/connector.ts";
import { tellMissed } from "#notifications/missed.ts";
import { notify, startProgress } from "#notifications/notify.ts";
import { privateThread } from "#notifications/place.ts";
import { guessTimeZone } from "#settings.ts";
import { startThreadOn } from "#thread/threads.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toListeners } from "#updates.ts";
import { opened } from "./connections/apple-push-api.ts";
import { eventually, inControl, twoPeople, using } from "./home.ts";
import { lumkinWith } from "./local-workspaces.ts";
import { logged } from "./logged.ts";
import { connectBot, eventAt, inNewDataDirectory, main, ServerDatabase } from "./new-database.ts";

let relay: Awaited<ReturnType<typeof runningRelay>>;

beforeAll(async () => {
  relay = await runningRelay();
});

afterAll(() => relay.close());

const phone = () => {
  const token = randomBytes(32).toString("hex");
  const key = randomBytes(32).toString("base64");

  return { token, key, device: () => ({ address: addressOf(token), key }) };
};

const addressOf = (token: string) => seal(JSON.stringify(relay.keys), "address", token);

const Services = Layer.mergeAll(
  inNewDataDirectory(ServerDatabase),
  toListeners,
  inProcess,
  TestClock.layer(),
);

const answers = (text: string, threadId = main) =>
  Effect.flatMap(Clock.currentTimeMillis, (now) =>
    logged(
      threadId,
      "model-responded",
      {
        api: "a",
        provider: "p",
        model: "m",
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
        stopReason: "stop",
        content: [{ type: "text", text }],
      },
      now,
    ),
  );

const withPhone = <A, E>(
  test: (given: {
    readonly phone: ReturnType<typeof phone>;
    readonly session: string;
    readonly received: () => ReadonlyArray<any>;
    readonly told: () => ReadonlyArray<any>;
  }) => Effect.Effect<A, E, Layer.Success<typeof Services> | PushRelay | Scope.Scope>,
) =>
  Effect.gen(function* () {
    const mine = phone();
    const received = () => relay.apple.to(mine.token).map(({ body }) => JSON.parse(body));

    yield* TestClock.setTime(Date.parse("2026-12-28T09:00:00Z"));
    yield* guessTimeZone("UTC");
    const session = yield* newSession((yield* Member).id, "Lumkin (iPhone)");

    yield* keepPushDevice(session, mine.device());

    return yield* test({
      phone: mine,
      session,
      received,
      told: () => received().map(({ sealed }) => opened(mine.key, sealed)),
    });
  }).pipe(
    Effect.provide(
      Layer.merge(Services, Layer.unwrap(Effect.sync(() => PushRelay.layerAt(relay.url)))),
    ),
    Effect.scoped,
  );

it.live("notifies a phone through the relay, with nothing to read on the way", () =>
  withPhone(({ received, told }) =>
    Effect.gen(function* () {
      const asked = yield* answers("家".repeat(5000));
      const side = yield* startThreadOn(yield* eventAt(asked));
      const progress = startProgress();

      yield* answers("The dentist is at eleven.", side);
      yield* TestClock.adjust("5 seconds");
      expect(yield* notify(progress)).toEqual(Option.none());

      expect(told()).toMatchObject([
        { kind: "answer", thread: "main" },
        { kind: "answer", thread: side, text: "The dentist is at eleven." },
      ]);
      expect(received()[1]).toEqual({
        aps: {
          alert: { "loc-key": "notifications.new" },
          "mutable-content": 1,
          sound: "default",
          "interruption-level": "active",
        },
        sealed: expect.any(String),
      });
      expect(JSON.stringify(received())).not.toContain(side);
    }),
  ),
);

it.live("waits as long as the relay says before trying again", () =>
  withPhone(({ phone: { token }, received, told }) =>
    Effect.gen(function* () {
      const progress = startProgress();

      relay.apple.refuse(token, 503, "ServiceUnavailable");
      yield* answers("Worth the wait.");
      yield* TestClock.adjust("5 seconds");
      const now = yield* Clock.currentTimeMillis;
      expect(yield* notify(progress)).toEqual(Option.some(now + 15 * 60 * 1000));

      relay.apple.accept(token);
      yield* TestClock.adjust("14 minutes");
      yield* notify(progress);
      expect(received()).toHaveLength(1);
      yield* TestClock.adjust("1 minute");
      expect(yield* notify(progress)).toEqual(Option.none());
      expect(told()).toHaveLength(2);
    }),
  ),
);

it.live("waits longer each time the relay can't be reached, up to 15 minutes", () =>
  withPhone(() =>
    Effect.gen(function* () {
      const progress = startProgress();
      const waits: Array<number> = [];

      yield* answers("Is anyone there?");
      yield* TestClock.adjust("5 seconds");
      while (waits.length < 12) {
        const now = yield* Clock.currentTimeMillis;
        const next = yield* notify(progress);

        if (Option.isNone(next)) {
          break;
        }
        waits.push((next.value - now) / 1000);
        yield* TestClock.setTime(next.value);
      }

      expect(waits).toEqual([1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 900, 900]);
    }).pipe(Effect.provide(PushRelay.layerAt("http://127.0.0.1:1"))),
  ),
);

it.live("forgets a phone that's gone, and keeps one address for each phone", () =>
  withPhone(({ phone: mine, session, received }) =>
    Effect.gen(function* () {
      const { id } = yield* Member;
      const again = yield* newSession(id, "Lumkin (iPhone)");
      const tablet = phone();

      yield* keepPushDevice(again, mine.device());
      yield* keepPushDevice(yield* newSession(id, "Lumkin (iPad)"), tablet.device());
      expect(yield* pushDevicesOf(id)).toMatchObject([{ key: mine.key }, { key: tablet.key }]);

      relay.apple.refuse(mine.token, 410, "Unregistered");
      yield* answers("Only for the tablet.");
      yield* TestClock.adjust("5 seconds");
      yield* notify();
      expect(received()).toHaveLength(1);
      expect(relay.apple.to(tablet.token)).toHaveLength(1);
      expect(yield* pushDevicesOf(id)).toMatchObject([{ key: tablet.key }]);

      yield* keepPushDevice(session, {
        token: mine.token,
        app: "io.github.lumkin.test",
        team: "TEAM123456",
        sandbox: false,
        key: mine.key,
      });
      yield* keepPushDevice(session, mine.device());
      expect(yield* pushDevicesOf(id)).toMatchObject([
        { address: expect.any(String), key: mine.key },
        { key: tablet.key },
      ]);
    }),
  ),
);

it.live("says once, somewhere that reaches them, that notifications were missed", () =>
  withPhone(({ phone: { token } }) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const progress = startProgress();
      const said = sql`select thread_id as threadId, data ->> '$.content[0].text' as text from queue`;
      const text =
        "Some notifications didn't get through. Anything you missed is in the Lumkin app.";

      yield* connectBot;
      yield* linkAccount("telegram", "7", (yield* Member).id);
      const { threadId: telegram } = yield* threadFor("telegram", "7", "private");

      yield* TestClock.setTime(Date.parse("2026-12-28T22:30:00Z"));
      relay.apple.refuse(token, 503, "ServiceUnavailable");
      yield* answers("Missed.");
      yield* TestClock.adjust("5 seconds");
      for (const wait of ["15 minutes", "15 minutes", "15 minutes"] as const) {
        yield* notify(progress);
        expect(yield* tellMissed()).toEqual(Option.none());
        expect(yield* privateThread()).toBe(main);
        yield* TestClock.adjust(wait);
      }
      yield* notify(progress);
      expect(yield* privateThread()).toBe(telegram);
      expect(yield* tellMissed()).toEqual(Option.some(Date.parse("2026-12-29T07:00:00Z")));
      expect(yield* said).toEqual([]);

      yield* TestClock.setTime(Date.parse("2026-12-29T07:00:00Z"));
      yield* answers("Missed too.");
      yield* TestClock.adjust("5 seconds");
      yield* notify(progress);
      yield* tellMissed();
      yield* tellMissed();
      expect(yield* said).toEqual([{ threadId: telegram, text }]);

      relay.apple.accept(token);
      yield* TestClock.adjust("15 minutes");
      yield* notify(progress);
      yield* tellMissed();
      expect(yield* privateThread()).toBe(main);
      expect(yield* said).toHaveLength(1);
    }),
  ),
);

it.live("tries the app again a day after it missed something", () =>
  withPhone(({ session }) =>
    Effect.gen(function* () {
      const [device] = yield* pushDevicesOf((yield* Member).id);

      if (device === undefined) {
        return yield* Effect.die(`no phone for ${session}`);
      }
      yield* connectBot;
      yield* linkAccount("telegram", "7", (yield* Member).id);
      const { threadId: telegram } = yield* threadFor("telegram", "7", "private");

      yield* pushDeviceMissed(device, yield* Clock.currentTimeMillis);
      yield* TestClock.adjust("23 hours");
      expect(yield* privateThread()).toBe(telegram);
      yield* TestClock.adjust("1 hour");
      expect(yield* privateThread()).toBe(main);
      expect(yield* tellMissed()).toEqual(Option.none());
    }),
  ),
);

it.live("says nothing about missed notifications while another of their phones gets them", () =>
  withPhone(({ phone: { token } }) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { id } = yield* Member;
      const progress = startProgress();

      yield* keepPushDevice(yield* newSession(id, "Lumkin (iPad)"), phone().device());
      relay.apple.refuse(token, 503, "ServiceUnavailable");
      yield* answers("On the tablet.");
      yield* TestClock.adjust("5 seconds");
      for (let tried = 0; tried < 4; tried += 1) {
        yield* notify(progress);
        yield* TestClock.adjust("15 minutes");
      }

      expect((yield* pushDevicesOf(id)).map(({ missedAt }) => missedAt === null)).toEqual([
        false,
        true,
      ]);
      expect(yield* tellMissed()).toEqual(Option.none());
      expect(yield* sql`select 1 from queue`).toEqual([]);
    }),
  ),
);

it.live("doesn't ask for a key for an app that uses the relay", () =>
  withPhone(() =>
    Effect.gen(function* () {
      const { blockedReason = Effect.succeedNone } = yield* notificationsConnector;

      expect(yield* privateThread()).toBe(main);
      expect(yield* blockedReason).toMatchObject({
        value: expect.stringContaining("nothing to set up"),
      });
    }),
  ),
);

it.live("turns on from the app without anyone setting anything up", () =>
  twoPeople(
    ([, ben], home) =>
      Effect.gen(function* () {
        const his = yield* using(home, ben);
        const mine = phone();
        const state = Effect.map(his.ask("/notifications"), ({ text }) => JSON.parse(text));
        const turnOn = (body: object) =>
          Effect.map(his.ask("/notifications", body, his.cookie, "PUT"), ({ status }) => status);

        expect(yield* turnOn({ ...mine.device(), address: "not sealed" })).toBe(400);
        expect(yield* turnOn(mine.device())).toBe(204);
        expect(yield* state).toEqual({ on: true, ready: true, canSetUp: false, relay: true });

        yield* inControl(home, newUnconfirmedSession(ben.id));
        yield* his.send("Hi");
        yield* Effect.sync(() => relay.apple.to(mine.token)).pipe(
          Effect.filterOrFail((received) => received.length === 1),
          eventually,
        );
      }),
    () => lumkinWith({ pushRelay: PushRelay.layerAt(relay.url) }),
  ).pipe(Effect.scoped),
);
