import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Clock, type Duration, Effect, Layer, Option, Redacted, type Scope } from "effect";
import { TestClock } from "effect/testing";

import { lumkinWith } from "./local-workspaces.ts";
import { hold } from "#held/actions.ts";
import { ApplePush } from "#connections/apple-push.ts";
import { PushRelay } from "#connections/push-relay.ts";
import { keepPushDevice, pushDevicesOf } from "#control/push-devices.ts";
import { threadFor } from "#external/threads.ts";
import { confirmSignIn, newUnconfirmedSession } from "#login/new-sign-ins.ts";
import { endSession, newSession } from "#login/sessions.ts";
import { Member } from "#member/member.ts";
import { notify, startProgress } from "#notifications/notify.ts";
import { stillUnread } from "#notifications/told.ts";
import { markRead, startThreadOn } from "#thread/threads.ts";
import { toListeners } from "#updates.ts";
import { opened, startApplePush } from "./connections/apple-push-api.ts";
import { eventually, inControl, twoPeople, using } from "./home.ts";
import { logged } from "./logged.ts";
import { eventAt, main, NewDatabase } from "./new-database.ts";

const phone = (letter = "a") => ({
  token: letter.repeat(64),
  app: "io.github.lumkin.test",
  team: "TEAM123456",
  sandbox: false,
  key: randomBytes(32).toString("base64"),
});

const logs = (threadId: string, type: string, data: object) =>
  Effect.flatMap(Clock.currentTimeMillis, (now) => logged(threadId, type, data, now));

const answers = (text: string, threadId = main, stopReason = "stop") =>
  logs(threadId, "model-responded", {
    api: "a",
    provider: "p",
    model: "m",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    stopReason,
    content: [{ type: "text", text }],
  });

const sends = (text: string, data: object = {}) =>
  logs(main, "sent", { ...data, content: text === "" ? [] : [{ type: "text", text }] });

const after = (wait: Duration.Input) => Effect.andThen(TestClock.adjust(wait), notify());

const Services = Layer.mergeAll(NewDatabase, toListeners, TestClock.layer(), PushRelay.layer);

const withPhone = <A, E>(
  test: (given: {
    readonly apple: Effect.Success<typeof startApplePush>;
    readonly device: ReturnType<typeof phone>;
    readonly session: string;
    readonly told: () => ReadonlyArray<any>;
  }) => Effect.Effect<A, E, Layer.Success<typeof Services> | ApplePush | Scope.Scope>,
) =>
  Effect.gen(function* () {
    const apple = yield* startApplePush;
    const device = phone();

    return yield* Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-12-28T09:00:00Z"));
      const session = yield* newSession((yield* Member).id, "Lumkin (iPhone)");

      yield* answers("From before the phone was there.");
      yield* TestClock.adjust("1 minute");
      yield* Effect.flatMap(ApplePush, ({ save }) => save(apple.key));
      yield* keepPushDevice(session, device);

      return yield* test({
        apple,
        device,
        session,
        told: () => apple.pushed.map(({ sealed }) => opened(device.key, sealed)),
      });
    }).pipe(Effect.provide(apple.layer.pipe(Layer.provideMerge(Services))));
  }).pipe(Effect.scoped);

it.live("tells a phone once about an answer nobody read, without Apple seeing it", () =>
  withPhone(({ apple, device, told }) =>
    Effect.gen(function* () {
      const seq = yield* answers("The dentist is at eleven.");

      yield* after("4 seconds");
      expect(apple.pushed).toEqual([]);
      yield* after("1 second");
      yield* after("1 minute");

      expect(told()).toEqual([
        {
          kind: "answer",
          language: "en",
          thread: "main",
          event: yield* eventAt(seq),
          text: "The dentist is at eleven.",
        },
      ]);
      expect(apple.pushed).toMatchObject([
        {
          token: device.token,
          topic: device.app,
          id: yield* eventAt(seq),
          aps: {
            alert: { "loc-key": "notifications.new" },
            "mutable-content": 1,
            "interruption-level": "active",
          },
        },
      ]);
      expect(JSON.stringify(apple.pushed)).not.toContain("dentist");
    }),
  ),
);

it.live("stays quiet about what was read, steps on the way, and chats that aren't in the app", () =>
  withPhone(({ apple }) =>
    Effect.gen(function* () {
      const { threadId } = yield* threadFor("telegram", "7", "private");

      yield* markRead(main, yield* answers("Read right away."));
      yield* answers("Looking that up.", main, "toolUse");
      yield* answers("Sent on Telegram.", threadId);
      yield* logs(main, "turn-finished", { reason: "done" });
      yield* after("5 seconds");

      expect(apple.pushed).toEqual([]);
    }),
  ),
);

it.live("says what kind of message it is, and lets only what can't wait through a Focus", () =>
  withPhone(({ apple, told }) =>
    Effect.gen(function* () {
      const asked = yield* answers("Three family rooms near the station.");
      const side = yield* startThreadOn(yield* eventAt(asked));
      yield* after("5 seconds");
      apple.pushed.length = 0;
      const about = {
        title: "Dentist",
        place: "Ebisu",
        from: 1_767_150_000_000,
        to: 1_767_153_600_000,
        allDay: false,
      };

      yield* sends("Bins go out today.", { automationId: randomUUID() });
      yield* sends("", { automationId: randomUUID(), event: about });
      yield* sends("Your backups have fallen behind.");
      yield* sends("Rosie's is closed today.", { name: "Heads-up", runThreadId: randomUUID() });
      yield* sends("Ana isn't free on Friday.", {
        name: "The Lims",
        runThreadId: randomUUID(),
        card: { id: randomUUID(), group: "The Lims, at home", why: "Cy asked about dinner." },
      });
      const note = yield* hold(
        { threadId: main, callId: "note" },
        {
          kind: "share",
          group: { threadId: side, name: "The Lims" },
          words: "Leo can't eat nuts.",
          why: "Cy asked about cake.",
          from: [{ kind: "note", id: randomUUID(), version: "" }],
          record: { kind: "note", text: "Leo can't eat nuts." },
          until: null,
        },
      );
      yield* sends("Leo can't eat nuts.", {
        runThreadId: randomUUID(),
        card: { id: note, group: "The Lims", why: "Cy asked about cake." },
      });
      yield* answers("The cheapest is ¥32,000.", side);
      yield* logs(main, "turn-finished", { reason: "failed" });
      yield* logs(main, "run-failed", { name: "Morning summary" });
      yield* after("5 seconds");

      expect(told()).toMatchObject([
        { kind: "reminder", thread: "main", text: "Bins go out today." },
        { kind: "reminder", about },
        { kind: "message", thread: "main", text: "Your backups have fallen behind." },
        { kind: "message", name: "Heads-up", text: "Rosie's is closed today." },
        { kind: "card", name: "The Lims, at home", text: "Ana isn't free on Friday." },
        { kind: "card", name: "The Lims", note: true, text: "Leo can't eat nuts." },
        {
          kind: "answer",
          thread: side,
          topic: "Three family rooms near the station.",
          text: "The cheapest is ¥32,000.",
        },
        { kind: "failed" },
        { kind: "failed", name: "Morning summary" },
      ]);
      expect(apple.pushed.map(({ aps }) => aps["interruption-level"])).toEqual([
        "time-sensitive",
        "time-sensitive",
        "active",
        "active",
        "active",
        "active",
        "active",
        "active",
        "active",
      ]);
    }),
  ),
);

it.live("lists what nobody read for an app that's open, whether or not a phone was told", () =>
  withPhone(({ apple }) =>
    Effect.gen(function* () {
      const earlier = [expect.objectContaining({ text: "From before the phone was there." })];
      const dentist = yield* answers("The dentist is at eleven.");
      expect(yield* stillUnread).toEqual(earlier);

      yield* after("5 seconds");
      yield* after("1 minute");
      expect(apple.pushed).toHaveLength(1);
      const listed = [
        ...earlier,
        {
          kind: "answer",
          thread: "main",
          event: yield* eventAt(dentist),
          text: "The dentist is at eleven.",
        },
      ];
      expect(yield* stillUnread).toMatchObject(listed);
      expect(yield* stillUnread).toMatchObject(listed);

      yield* markRead(main, dentist);
      expect(yield* stillUnread).toEqual([]);

      yield* answers("Old by the time the app asks.");
      yield* TestClock.adjust("2 hours");
      expect(yield* stillUnread).toEqual([]);
    }),
  ),
);

it.live("fits a long answer in what Apple takes", () =>
  withPhone(({ apple, told }) =>
    Effect.gen(function* () {
      const asked = yield* answers("家".repeat(5000));
      const side = yield* startThreadOn(yield* eventAt(asked));

      yield* answers(`${"家".repeat(498)}😀${"家".repeat(5000)}`, side);
      yield* after("5 seconds");

      expect(told()[1].text).toBe(`${"家".repeat(498)}…`);
      expect(told()[1].topic).toHaveLength(100);
      for (const { aps, sealed } of apple.pushed) {
        expect(Buffer.byteLength(JSON.stringify({ aps, sealed }))).toBeLessThan(4096);
      }
    }),
  ),
);

it.live("asks about a new sign-in on the phones that were there first", () =>
  withPhone(({ apple, told }) =>
    Effect.gen(function* () {
      const { id } = yield* Member;
      const token = yield* newUnconfirmedSession(id, "Mozilla/5.0 (Macintosh) Version/19 Safari/1");

      yield* TestClock.adjust("1 second");
      yield* keepPushDevice(token, phone("b"));
      yield* after("5 seconds");
      yield* after("1 minute");

      expect(told()).toMatchObject([
        { kind: "sign-in", language: "en", device: { app: "safari", system: "mac" } },
      ]);
      expect(apple.pushed).toMatchObject([
        { token: "a".repeat(64), aps: { "interruption-level": "time-sensitive" } },
      ]);

      yield* endSession(yield* newUnconfirmedSession(id));
      yield* newUnconfirmedSession(id, "Lumkin (iPad)");
      yield* after("5 seconds");
      expect(told().slice(1)).toMatchObject([{ device: { app: "lumkin", system: "ipad" } }]);

      yield* confirmSignIn(id, told()[0].signIn);
      yield* newUnconfirmedSession(id);
      yield* after("5 seconds");
      expect(
        apple.pushed
          .slice(2)
          .map(({ token }) => token.slice(0, 1))
          .toSorted((a, b) => a.localeCompare(b)),
      ).toEqual(["a", "b"]);
    }),
  ),
);

it.live("stops once the phone signs out, or Apple says it's gone", () =>
  withPhone(({ apple, device, session }) =>
    Effect.gen(function* () {
      const { id } = yield* Member;
      const tablet = yield* newSession(id, "Lumkin (iPad)");

      yield* keepPushDevice(tablet, phone("b"));
      yield* endSession(session);
      yield* answers("Only for the tablet.");
      yield* after("5 seconds");
      expect(apple.pushed.map(({ token }) => token)).toEqual(["b".repeat(64)]);

      apple.answers.push({ status: 410, reason: "Unregistered" });
      yield* answers("For nobody.");
      yield* after("5 seconds");
      expect(yield* pushDevicesOf(id)).toEqual([]);

      yield* keepPushDevice(tablet, device);
      yield* keepPushDevice(yield* newSession(id, "Lumkin (iPhone)"), device);
      expect(yield* pushDevicesOf(id)).toHaveLength(1);
    }),
  ),
);

it.live("doesn't repeat what Apple refused, or tell anyone about it hours later", () =>
  withPhone(({ apple, told }) =>
    Effect.gen(function* () {
      apple.answers.push({ status: 400, reason: "BadTopic" });
      yield* answers("Refused.");
      yield* after("5 seconds");
      yield* after("1 minute");
      expect(apple.pushed).toEqual([]);

      yield* answers("Too old by now.");
      yield* TestClock.adjust("2 hours");
      yield* answers("Fresh.");
      yield* after("5 seconds");
      expect(told()).toMatchObject([{ text: "Fresh." }]);
    }),
  ),
);

it.live("tries again while Apple can't be reached", () =>
  withPhone(({ apple, told }) =>
    Effect.gen(function* () {
      apple.answers.push(
        { status: 503, reason: "ServiceUnavailable" },
        { status: 403, reason: "ExpiredProviderToken" },
      );
      const progress = startProgress();
      yield* answers("Worth the wait.");
      yield* TestClock.adjust("5 seconds");
      yield* notify(progress);
      yield* notify(progress);
      yield* TestClock.adjust("1 second");
      yield* notify(progress);
      expect(told()).toEqual([]);
      yield* TestClock.adjust("2 seconds");
      expect(yield* notify(progress)).toEqual(Option.none());

      expect(told()).toMatchObject([{ text: "Worth the wait." }]);
    }),
  ),
);

it.live("lets no phone hold up another, and forgets what was read or signed out meanwhile", () =>
  withPhone(({ apple, device, session }) =>
    Effect.gen(function* () {
      const progress = startProgress();
      const pushed = () => apple.pushed.map(({ token, id }) => [token.slice(0, 1), id]);
      const later = Effect.andThen(TestClock.adjust("5 seconds"), notify(progress));

      yield* keepPushDevice(yield* newSession((yield* Member).id, "Lumkin (iPad)"), phone("b"));
      apple.busy.add(device.token);
      const first = yield* eventAt(yield* answers("One."));
      yield* later;
      const second = yield* answers("Two.");
      yield* later;
      expect(pushed()).toEqual([
        ["b", first],
        ["b", yield* eventAt(second)],
      ]);

      apple.busy.clear();
      yield* markRead(main, second);
      const third = yield* eventAt(yield* answers("Three."));
      yield* later;
      expect(
        new Map(
          pushed()
            .slice(2)
            .map(([token, id]) => [token, id]),
        ),
      ).toEqual(
        new Map([
          ["a", third],
          ["b", third],
        ]),
      );

      apple.busy.add(device.token);
      yield* answers("Four.");
      yield* later;
      apple.busy.clear();
      yield* endSession(session);
      yield* later;
      expect(
        pushed()
          .slice(4)
          .map(([token]) => token),
      ).toEqual(["b"]);
    }),
  ),
);

it.live("keeps using the key that works when another with its id is refused", () =>
  withPhone(({ apple, device, told }) =>
    Effect.gen(function* () {
      const push = yield* ApplePush;
      const other = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
      const key = Redacted.make(other.export({ type: "pkcs8", format: "pem" }).toString());

      expect(yield* Effect.flip(push.check({ id: apple.key.id, key }, device))).toMatchObject({
        _tag: "KeyRefused",
      });
      yield* answers("Still here.");
      yield* after("5 seconds");
      expect(told()).toMatchObject([{ text: "Still here." }]);
    }),
  ),
);

it.live("keeps what Apple won't take the key for, and sends it once Apple does", () =>
  withPhone(({ apple, device, told }) =>
    Effect.gen(function* () {
      const progress = startProgress();
      const { accepted } = yield* ApplePush;

      apple.refusing.add("production");
      yield* answers("Not lost.");
      yield* TestClock.adjust("5 seconds");
      yield* notify(progress);
      expect(told()).toEqual([]);
      expect(yield* accepted(device)).toBe(false);

      apple.refusing.clear();
      yield* TestClock.adjust("1 second");
      yield* notify(progress);
      expect(told()).toMatchObject([{ text: "Not lost." }]);
      expect(yield* accepted(device)).toBe(true);
    }),
  ),
);

it.live("turns on from the app, once whoever runs Lumkin has added Apple's key", () =>
  Effect.gen(function* () {
    const apple = yield* startApplePush;
    const key = { id: apple.key.id, key: Redacted.value(apple.key.key) };

    yield* twoPeople(
      ([ana, ben], home) =>
        Effect.gen(function* () {
          const hers = yield* using(home, ana);
          const his = yield* using(home, ben);
          const connect = (who: typeof hers, body: object) =>
            Effect.map(who.ask("/connections/apple-push", body), ({ status }) => status);
          const turn = (who: typeof hers, method: string, body?: object) =>
            Effect.map(who.ask("/notifications", body, who.cookie, method), ({ status }) => status);

          const state = (who: typeof hers) =>
            Effect.map(who.ask("/notifications"), ({ text }) => JSON.parse(text));

          expect(yield* state(hers)).toEqual({
            on: false,
            ready: false,
            canSetUp: true,
            relay: true,
          });
          expect(yield* state(his)).toEqual({
            on: false,
            ready: false,
            canSetUp: false,
            relay: true,
          });
          expect(yield* connect(hers, key)).toBe(409);
          expect(yield* turn(hers, "PUT", { ...phone(), token: "../.." })).toBe(400);
          expect(yield* turn(hers, "PUT", phone())).toBe(204);
          expect(yield* turn(his, "PUT", { ...phone("b"), sandbox: true })).toBe(204);
          expect(yield* connect(his, key)).toBe(403);
          expect(yield* connect(hers, { ...key, key: "not a key" })).toBe(400);
          expect(yield* connect(hers, { ...key, id: "ZZZZZ99999" })).toBe(400);
          apple.refusing.add("sandbox");
          expect(yield* connect(hers, key)).toBe(400);
          apple.refusing.clear();
          expect(yield* connect(hers, key)).toBe(204);
          expect(yield* state(hers)).toEqual({
            on: true,
            ready: true,
            canSetUp: true,
            relay: true,
          });

          yield* inControl(home, newUnconfirmedSession(ana.id));
          yield* inControl(home, newUnconfirmedSession(ben.id));
          yield* hers.send("Hi");
          yield* his.send("Hi");
          yield* Effect.sync(() => new Set(apple.pushed.map(({ token }) => token))).pipe(
            Effect.filterOrFail((tokens) => tokens.size === 2),
            eventually,
          );

          expect(yield* turn(hers, "DELETE")).toBe(204);
          expect(yield* state(hers)).toEqual({
            on: false,
            ready: true,
            canSetUp: true,
            relay: true,
          });
        }),
      () => lumkinWith({ applePush: apple.layer }),
    );
  }).pipe(Effect.scoped),
);
