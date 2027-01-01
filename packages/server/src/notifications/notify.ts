import {
  Clock,
  Duration,
  Effect,
  Layer,
  Option,
  Queue,
  Schedule,
  type Schema,
  Stream,
} from "effect";

import { ApplePush } from "#connections/apple-push.ts";
import { type KeptDevice, pushDeviceGone, pushDevicesOf } from "#control/push-devices.ts";
import { recordNotified, unnotifiedQuestions } from "#login/new-sign-ins.ts";
import { Member } from "#member/member.ts";
import { readSettings } from "#settings.ts";
import { Updates } from "#updates.ts";
import { sealed } from "./sealed.ts";
import { notifiedUpTo, unreadSince } from "./unread.ts";

const settles = Duration.toMillis("5 seconds");
const worthTelling = Duration.toMillis("1 hour");
const keptByApple = Duration.toMillis("1 day");
const longestText = 500;
const longestName = 100;

const wakes = new Set(["thread-changed", "sign-ins-changed"]);

const longestWait = Duration.toMillis("1 minute");

interface Progress {
  readonly sent: Set<string>;
  readonly waits: Map<string, { readonly until: number; readonly failures: number }>;
}

export const startProgress = (): Progress => ({ sent: new Set(), waits: new Map() });

interface Notice {
  readonly id: string;
  readonly createdAt: number;
  readonly group: string;
  readonly urgent: boolean;
  readonly onlyTrusted: boolean;
  readonly told: Schema.Json;
}

const shortened = (text: string, longest: number) =>
  text.length > longest ? `${text.slice(0, longest - 1).replace(/[\uD800-\uDBFF]$/, "")}…` : text;

const payloadFor = (device: KeptDevice, { group, urgent, told }: Notice) => ({
  aps: {
    alert: { "loc-key": "notifications.new" },
    "mutable-content": 1,
    sound: "default",
    "thread-id": group,
    "interruption-level": urgent ? "time-sensitive" : "active",
  },
  sealed: sealed(device.key, JSON.stringify(told)),
});

const sending = (device: KeptDevice, notice: Notice) => `${device.token} ${notice.id}`;

const isFor =
  (notice: Notice) =>
  ({ createdAt, trusted }: KeptDevice) =>
    createdAt <= notice.createdAt && (trusted || !notice.onlyTrusted);

const sendTo = Effect.fn("notifications.sendTo")(function* (device: KeptDevice, notice: Notice) {
  const push = yield* ApplePush;
  const now = yield* Clock.currentTimeMillis;

  return yield* push
    .send(device, {
      id: notice.id,
      expiresAt: now + keptByApple,
      payload: payloadFor(device, notice),
    })
    .pipe(
      Effect.catchTags({
        DeviceGone: () => pushDeviceGone(device.token),
        PushNotSetUp: () => Effect.void,
        PushRefused: ({ reason }) =>
          Effect.logWarning("Apple refused a notification").pipe(
            Effect.annotateLogs("reason", reason),
          ),
      }),
      Effect.as(true),
      Effect.catchTags({
        PushUnavailable: () => Effect.succeed(false),
        KeyRefused: ({ reason }) =>
          Effect.logWarning("Apple refused the key for notifications").pipe(
            Effect.annotateLogs("reason", reason),
            Effect.as(false),
          ),
      }),
    );
});

const sendAll = Effect.fnUntraced(function* (
  device: KeptDevice,
  notices: ReadonlyArray<Notice>,
  { sent, waits }: Progress,
) {
  const wait = waits.get(device.token);

  if (wait !== undefined && wait.until > (yield* Clock.currentTimeMillis)) {
    return;
  }
  for (const notice of notices) {
    if (!(yield* sendTo(device, notice))) {
      const failures = (wait?.failures ?? 0) + 1;
      const pause = Math.min(1000 * 2 ** (failures - 1), longestWait);

      waits.set(device.token, { until: (yield* Clock.currentTimeMillis) + pause, failures });

      return;
    }
    waits.delete(device.token);
    sent.add(sending(device, notice));
  }
});

const waiting = Effect.fnUntraced(function* (since: number) {
  const { id: memberId } = yield* Member;
  const { "locale.language": language } = yield* readSettings();
  const unread = (yield* unreadSince(since)).map(
    ({ id, seq, threadId, main, kind, name, note, text, about, topic, createdAt }) => ({
      notice: {
        id,
        createdAt,
        group: threadId,
        urgent: kind === "reminder",
        onlyTrusted: false,
        told: {
          kind,
          language,
          thread: main ? "main" : threadId,
          event: id,
          ...(name === null ? {} : { name: shortened(name, longestName) }),
          ...(note ? { note } : {}),
          ...(topic === "" ? {} : { topic: shortened(topic, longestName) }),
          ...(text === "" ? {} : { text: shortened(text, longestText) }),
          ...(about === null
            ? {}
            : {
                about: {
                  ...about,
                  title: shortened(about.title, longestName),
                  place: shortened(about.place, longestName),
                },
              }),
        },
      },
      done: notifiedUpTo(threadId, seq),
    }),
  );
  const questions = (yield* unnotifiedQuestions(memberId, since)).map(
    ({ id, device, createdAt }) => ({
      notice: {
        id,
        createdAt,
        group: id,
        urgent: true,
        onlyTrusted: true,
        told: { kind: "sign-in", language, signIn: id, device },
      },
      done: recordNotified(id),
    }),
  );

  return [...questions, ...unread];
});

const forgetPassed = (
  { sent, waits }: Progress,
  devices: ReadonlyArray<KeptDevice>,
  notices: ReadonlyArray<Notice>,
) => {
  const tokens = new Set(devices.map(({ token }) => token));
  const current = new Set(
    devices.flatMap((device) => notices.map((notice) => sending(device, notice))),
  );

  for (const each of sent) {
    if (!current.has(each)) {
      sent.delete(each);
    }
  }
  for (const token of waits.keys()) {
    if (!tokens.has(token)) {
      waits.delete(token);
    }
  }
};

export const notify = Effect.fn("notifications.notify")(function* (progress = startProgress()) {
  const { id: memberId } = yield* Member;
  const devices = yield* pushDevicesOf(memberId);
  const { key } = yield* ApplePush;
  const { sent, waits } = progress;

  if (devices.length === 0 || Option.isNone(yield* key)) {
    return Option.none<number>();
  }
  const now = yield* Clock.currentTimeMillis;
  const since = Math.max(
    now - worthTelling,
    Math.min(...devices.map(({ createdAt }) => createdAt)),
  );
  const all = yield* waiting(since);

  forgetPassed(
    progress,
    devices,
    all.map(({ notice }) => notice),
  );
  const settled = all.filter(({ notice }) => notice.createdAt + settles <= now);
  const next = all.find((each) => !settled.includes(each));
  const unsentTo = (device: KeptDevice) =>
    settled.flatMap(({ notice }) =>
      isFor(notice)(device) && !sent.has(sending(device, notice)) ? [notice] : [],
    );

  yield* Effect.forEach(devices, (device) => sendAll(device, unsentTo(device), progress), {
    concurrency: "unbounded",
    discard: true,
  });

  const held = new Set(devices.flatMap(unsentTo).map(({ group }) => group));
  const times = [
    ...(next === undefined ? [] : [next.notice.createdAt + settles]),
    ...devices.flatMap((device) =>
      unsentTo(device).length === 0 ? [] : [waits.get(device.token)?.until ?? now],
    ),
  ];

  for (const { notice, done } of settled) {
    if (!held.has(notice.group)) {
      yield* done;
    }
  }

  return times.length === 0 ? Option.none<number>() : Option.some(Math.min(...times));
});

const loop = Effect.fnUntraced(function* (progress: Progress) {
  const updates = yield* (yield* Updates).listen("notifications");
  const changes = yield* Queue.sliding<void>(1);

  yield* updates.pipe(
    Stream.filter(({ type }) => wakes.has(type)),
    Stream.runForEach(() => Queue.offer(changes, undefined)),
    Effect.forkScoped,
  );

  while (true) {
    const next = yield* notify(progress);
    const now = yield* Clock.currentTimeMillis;

    yield* Option.match(next, {
      onNone: () => Queue.take(changes),
      onSome: (at) =>
        Effect.raceFirst(Queue.take(changes), Effect.sleep(Duration.millis(Math.max(0, at - now)))),
    });
  }
}, Effect.scoped);

export const Notify = Layer.effectDiscard(
  loop(startProgress()).pipe(
    Effect.catchCause((cause) => Effect.logWarning("Could not send notifications", cause)),
    Effect.repeat(Schedule.spaced(Duration.seconds(30))),
    Effect.forkScoped,
  ),
);
