import { randomBytes } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Clock, Effect, Layer, Option, type Scope } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import {
  createAutomation,
  createReminder,
  listScheduled,
  updateReminder,
} from "#automations/automations.ts";
import { recordFailure } from "#automations/failures.ts";
import { sendFromRun } from "#automations/messages.ts";
import { runDue } from "#automations/runs.ts";
import { TellStopped } from "#connections/telling.ts";
import { ApplePush } from "#connections/apple-push.ts";
import { linkAccount, unlinkMember } from "#control/linked.ts";
import { isRelayed, keepPushDevice, pushDevicesOf } from "#control/push-devices.ts";
import { setBlocked, threadFor } from "#external/threads.ts";
import { endSession, newSession } from "#login/sessions.ts";
import { Member } from "#member/member.ts";
import { notificationsConnector } from "#notifications/connector.ts";
import { privateThread } from "#notifications/place.ts";
import { guessTimeZone, updateSetting } from "#settings.ts";
import { Telegram } from "#telegram/telegram.ts";
import { startThreadOn } from "#thread/threads.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toListeners } from "#updates.ts";
import { startApplePush } from "./connections/apple-push-api.ts";
import { logged } from "./logged.ts";
import { soon } from "./waiting.ts";
import {
  connectBot,
  eventAt,
  inNewDataDirectory,
  main,
  owner,
  ServerDatabase,
} from "./new-database.ts";

const Services = Layer.mergeAll(
  inNewDataDirectory(ServerDatabase),
  toListeners,
  inProcess,
  TestClock.layer(),
);

const says = Effect.fnUntraced(function* (threadId: string) {
  const now = yield* Clock.currentTimeMillis;

  return yield* logged(
    threadId,
    "input",
    {
      queueId: "00000000-0000-4000-8000-0000000000aa",
      authorId: owner,
      receivedAt: now,
      content: [{ type: "text", text: "Hi" }],
    },
    now,
  );
});

const chats = Effect.gen(function* () {
  yield* TestClock.setTime(Date.parse("2026-12-28T09:00:00Z"));
  yield* guessTimeZone("UTC");
  yield* connectBot;
  yield* linkAccount("telegram", "7", (yield* Member).id);

  return {
    telegram: (yield* threadFor("telegram", "7", "private")).threadId,
    group: (yield* threadFor("telegram", "-7", "shared")).threadId,
  };
});

const turnOnWith = Effect.fnUntraced(function* ({
  key,
}: Pick<Effect.Success<typeof startApplePush>, "key">) {
  const session = yield* newSession((yield* Member).id, "Lumkin (iPhone)");

  yield* Effect.flatMap(ApplePush, ({ save }) => save(key));
  yield* keepPushDevice(session, {
    token: "a".repeat(64),
    app: "io.github.lumkin.test",
    team: "TEAM123456",
    sandbox: false,
    key: randomBytes(32).toString("base64"),
  });

  return session;
});

const turnOnInApp = Effect.flatMap(startApplePush, turnOnWith);

const places = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql<{ readonly text: string; readonly threadId: string }>`
    select data ->> '$.content[0].text' as text, thread_id as threadId from queue
    where kind = 'notice' order by text
  `;
});

const test = <A, E>(
  name: string,
  effect: Effect.Effect<A, E, Layer.Success<typeof Services> | Scope.Scope>,
) => it.live(name, () => effect.pipe(Effect.scoped, Effect.provide(Services)));

test(
  "reaches the owner in the private chat they wrote in last, if it can notify them",
  Effect.gen(function* () {
    const { telegram, group } = yield* chats;

    yield* says(telegram);
    yield* says(main);
    expect(yield* privateThread()).toBe(telegram);

    const session = yield* turnOnInApp;
    expect(yield* privateThread()).toBe(main);
    yield* says(telegram);
    yield* says(group);
    expect(yield* privateThread()).toBe(telegram);
    yield* setBlocked("telegram", "7", true);
    expect(yield* privateThread()).toBe(main);
    yield* endSession(session);
    expect(yield* privateThread()).toBe(main);
  }),
);

test(
  "stops counting on Telegram once it turns the bot down, and says so once where it still can",
  Effect.gen(function* () {
    const { telegram } = yield* chats;
    const { bot, refused } = yield* Telegram;
    const { id } = yield* Member;
    const said = Effect.map(places, (all) => all.filter(({ text }) => text.includes("Telegram")));
    const told = { threadId: main, text: expect.stringContaining("no longer accepts my bot's") };

    yield* updateSetting("notifications.place", "telegram");
    yield* says(telegram);
    yield* TestClock.setTime(Date.parse("2026-12-28T23:30:00Z"));
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* Layer.build(TellStopped);
        yield* refused(Option.getOrThrow(yield* bot).token);
        expect(yield* privateThread()).toBe(main);
        yield* Effect.sleep("100 millis").pipe(TestClock.withLive);
        expect(yield* said).toEqual([]);
        yield* TestClock.setTime(Date.parse("2026-12-29T07:00:00Z"));
        yield* soon(Effect.filterOrFail(said, (all) => all.length === 1)).pipe(TestClock.withLive);
      }),
    );
    yield* Effect.scoped(
      Effect.andThen(
        Layer.build(Layer.fresh(TellStopped)),
        Effect.sleep("100 millis").pipe(TestClock.withLive),
      ),
    );
    expect(yield* said).toEqual([told]);

    yield* connectBot;
    yield* linkAccount("telegram", "7", id);
    expect(yield* privateThread()).toBe(telegram);
  }),
);

test(
  "reaches the owner only where they asked, once that place can",
  Effect.gen(function* () {
    const { telegram } = yield* chats;
    const why = (place: string) =>
      Effect.map(Effect.flip(updateSetting("notifications.place", place)), String);

    expect(yield* Effect.flip(updateSetting("notifications.place", "app"))).toMatchObject({
      why: expect.stringContaining("turn on notifications in the Lumkin app"),
    });
    expect(yield* why("email")).toContain("CantChange");

    const session = yield* turnOnInApp;
    yield* updateSetting("notifications.place", "app");
    yield* says(telegram);
    expect(yield* privateThread()).toBe(main);

    yield* endSession(session);
    expect(yield* privateThread()).toBe(telegram);

    yield* updateSetting("notifications.place", "telegram");
    yield* setBlocked("telegram", "7", true);
    expect(yield* Effect.flip(updateSetting("notifications.place", "telegram"))).toMatchObject({
      why: expect.stringContaining("can't be reached on telegram"),
    });
  }),
);

test(
  "moves reminders that were already set, but never a group's or between threads in the app",
  Effect.gen(function* () {
    const { telegram, group } = yield* chats;
    const at = "2026-12-28T10:00";

    yield* says(telegram);
    yield* says(group);
    const side = yield* startThreadOn(yield* eventAt(yield* says(main)));
    yield* says(side);
    yield* createReminder(telegram, { message: "From Telegram", at });
    yield* createReminder(group, { message: "From the group", at });
    yield* createReminder(side, { message: "From a side thread", at });
    yield* turnOnInApp;
    yield* updateSetting("notifications.place", "app");
    yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00Z"));
    yield* runDue();

    expect(yield* places).toEqual([
      { text: "From Telegram", threadId: main },
      { text: "From a side thread", threadId: side },
      { text: "From the group", threadId: group },
    ]);
  }),
);

test(
  "goes elsewhere while Apple refuses the key",
  Effect.gen(function* () {
    const { telegram } = yield* chats;
    const { id } = yield* Member;
    const apple = yield* startApplePush;

    yield* Effect.gen(function* () {
      const { send } = yield* ApplePush;

      yield* turnOnWith(apple);
      yield* says(telegram);
      yield* says(main);
      expect(yield* privateThread()).toBe(main);

      const [device] = yield* pushDevicesOf(id);
      if (device === undefined || isRelayed(device)) {
        throw new Error("No phone");
      }
      const push = send(device, { id: "one", expiresAt: 0, payload: { aps: {} } });

      apple.refusing.add("production");
      expect(yield* Effect.flip(push)).toMatchObject({ _tag: "KeyRefused" });
      expect(yield* privateThread()).toBe(telegram);
      apple.refusing.clear();
      yield* push;
      expect(yield* privateThread()).toBe(main);
    }).pipe(Effect.provide(apple.layer));
  }),
);

test(
  "sends scheduled work, and word that it failed, to the same place",
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { telegram } = yield* chats;
    const at = "2026-12-28T10:00";

    yield* says(main);
    yield* says(telegram);
    yield* createAutomation(main, { name: "News", instructions: "Look.", readOnly: true, at });
    yield* updateSetting("notifications.place", "telegram");
    yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00Z"));
    yield* runDue();
    const [run] = yield* sql<{ readonly threadId: string }>`
      select thread_id as threadId from automation_runs
    `;

    expect(
      yield* sql`
      select json_array_length(data, '$.recent') as lines from queue
      where thread_id = ${run?.threadId ?? ""}
    `,
    ).toEqual([{ lines: 2 }]);

    yield* sendFromRun(run?.threadId ?? "", "call", "Snow tomorrow.");
    yield* recordFailure(run?.threadId ?? "");

    expect(yield* places).toEqual([{ text: "Snow tomorrow.", threadId: telegram }]);
    expect(
      yield* sql`select thread_id as threadId from queue where kind = 'automation-failed'`,
    ).toEqual([{ threadId: telegram }]);
  }),
);

test(
  "lets the owner change a reminder from any private chat, but not one from another in a group",
  Effect.gen(function* () {
    const { telegram, group } = yield* chats;

    yield* says(telegram);
    yield* says(group);
    yield* says(main);
    const { id } = yield* createReminder(main, { message: "Bins", at: "2026-12-28T10:00" });

    expect((yield* listScheduled(telegram)).map((each) => each.id)).toEqual([id]);
    expect((yield* updateReminder(telegram, id, { paused: true })).enabledAt).toBeNull();
    expect(yield* listScheduled(group)).toEqual([]);
  }),
);

test(
  "asks for Apple's key only once a phone wants notifications",
  Effect.gen(function* () {
    const { blockedReason = Effect.succeedNone } = yield* notificationsConnector;

    expect(yield* blockedReason).toMatchObject({
      value: expect.stringContaining("turn on notifications in the Lumkin app"),
    });
    yield* turnOnInApp;
    expect(Option.isNone(yield* blockedReason)).toBe(true);
  }),
);

test(
  "goes back to the app once Telegram is disconnected, or paired with another account",
  Effect.gen(function* () {
    const { telegram } = yield* chats;
    const { id } = yield* Member;

    yield* says(telegram);
    expect(yield* privateThread()).toBe(telegram);
    yield* unlinkMember("telegram", id);
    expect(yield* privateThread()).toBe(main);
    expect(String(yield* Effect.flip(updateSetting("notifications.place", "telegram")))).toContain(
      "CantChange",
    );
    yield* linkAccount("telegram", "8", id);
    expect(yield* privateThread()).toBe(main);
  }),
);
