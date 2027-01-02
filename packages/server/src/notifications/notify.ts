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
import { PushRelay } from "#connections/push-relay.ts";
import {
  isMissing,
  isRelayed,
  type KeptDevice,
  pushDeviceGone,
  pushDeviceMissed,
  pushDevicesOf,
} from "#control/push-devices.ts";
import { recordNotified, unnotifiedQuestions } from "#login/new-sign-ins.ts";
import { Member } from "#member/member.ts";
import { readSettings } from "#settings.ts";
import { Updates } from "#updates.ts";
import { tellMissed } from "./missed.ts";
import { sealed } from "./sealed.ts";
import { settles, toldOf, worthTelling } from "./told.ts";
import { notifiedUpTo, unreadSince } from "./unread.ts";

const keptByApple = Duration.toMillis("1 day");

const wakes = new Set(["thread-changed", "sign-ins-changed"]);

const longestWait = Duration.toMillis("1 minute");
const longestWaitForRelay = Duration.toMillis("15 minutes");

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

const payloadFor = (key: string, { group, urgent, told }: Notice) => ({
  aps: {
    alert: { "loc-key": "notifications.new" },
    "mutable-content": 1,
    sound: "default",
    "thread-id": group,
    "interruption-level": urgent ? "time-sensitive" : "active",
  },
  sealed: sealed(key, JSON.stringify(told)),
});

const sending = (device: KeptDevice, notice: Notice) => `${device.id} ${notice.id}`;

const isFor =
  (notice: Notice) =>
  ({ createdAt, trusted }: KeptDevice) =>
    createdAt <= notice.createdAt && (trusted || !notice.onlyTrusted);

const post = Effect.fnUntraced(function* (device: KeptDevice, notice: Notice) {
  const { send } = yield* ApplePush;
  const relay = yield* PushRelay;
  const { id, urgent, told } = notice;
  const expiresAt = (yield* Clock.currentTimeMillis) + keptByApple;

  yield* isRelayed(device)
    ? relay.send({
        address: device.address,
        id,
        expiresAt,
        urgent,
        sealed: sealed(device.key, JSON.stringify(told)),
      })
    : send(device, { id, expiresAt, payload: payloadFor(device.key, notice) });
});

const tryAgain = (retryAfter: Duration.Duration = Duration.zero) =>
  Effect.succeed(Option.some(Duration.toMillis(retryAfter)));

const sendTo = Effect.fn("notifications.sendTo")((device: KeptDevice, notice: Notice) =>
  post(device, notice).pipe(
    Effect.catchTags({
      DeviceGone: () => pushDeviceGone(device),
      PushNotSetUp: () => Effect.void,
      PushRefused: ({ reason }) =>
        Effect.logWarning("A notification was refused").pipe(Effect.annotateLogs("reason", reason)),
    }),
    Effect.as(Option.none<number>()),
    Effect.catchTags({
      PushUnavailable: ({ retryAfter }) => tryAgain(retryAfter),
      KeyRefused: ({ reason }) =>
        Effect.logWarning("Apple refused the key for notifications").pipe(
          Effect.annotateLogs("reason", reason),
          Effect.andThen(tryAgain()),
        ),
    }),
  ),
);

const sendAll = Effect.fnUntraced(function* (
  device: KeptDevice,
  notices: ReadonlyArray<Notice>,
  { sent, waits }: Progress,
) {
  const wait = waits.get(device.id);
  const longest = isRelayed(device) ? longestWaitForRelay : longestWait;

  if (wait !== undefined && wait.until > (yield* Clock.currentTimeMillis)) {
    return;
  }
  for (const notice of notices) {
    const askedToWait = yield* sendTo(device, notice);

    if (Option.isSome(askedToWait)) {
      const now = yield* Clock.currentTimeMillis;
      const failures = (wait?.failures ?? 0) + 1;
      const pause = Math.min(Math.max(1000 * 2 ** (failures - 1), askedToWait.value), longest);
      const until = now + pause;

      waits.set(device.id, { until, failures });
      if (until >= notice.createdAt + worthTelling && !isMissing(device, now)) {
        yield* pushDeviceMissed(device, now);
      }

      return;
    }
    waits.delete(device.id);
    sent.add(sending(device, notice));
    if (device.missedAt !== null) {
      yield* pushDeviceMissed(device, null);
    }
  }
});

const waiting = Effect.fnUntraced(function* (since: number) {
  const { id: memberId } = yield* Member;
  const { "locale.language": language } = yield* readSettings();
  const unread = (yield* unreadSince(since, "not told yet")).map((each) => ({
    notice: {
      id: each.id,
      createdAt: each.createdAt,
      group: each.threadId,
      urgent: each.kind === "reminder",
      onlyTrusted: false,
      told: { ...toldOf(each), language },
    },
    done: notifiedUpTo(each.threadId, each.seq),
  }));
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
  const ids = new Set(devices.map(({ id }) => id));
  const current = new Set(
    devices.flatMap((device) => notices.map((notice) => sending(device, notice))),
  );

  for (const each of sent) {
    if (!current.has(each)) {
      sent.delete(each);
    }
  }
  for (const id of waits.keys()) {
    if (!ids.has(id)) {
      waits.delete(id);
    }
  }
};

export const notify = Effect.fn("notifications.notify")(function* (progress = startProgress()) {
  const { id: memberId } = yield* Member;
  const hasKey = Option.isSome(yield* Effect.flatMap(ApplePush, ({ key }) => key));
  const devices = (yield* pushDevicesOf(memberId)).filter((each) => hasKey || isRelayed(each));
  const { sent, waits } = progress;

  if (devices.length === 0) {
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
      unsentTo(device).length === 0 ? [] : [waits.get(device.id)?.until ?? now],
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
    const next = [yield* notify(progress), yield* tellMissed()].flatMap(Option.toArray);
    const now = yield* Clock.currentTimeMillis;

    yield* next.length === 0
      ? Queue.take(changes)
      : Effect.raceFirst(
          Queue.take(changes),
          Effect.sleep(Duration.millis(Math.max(0, Math.min(...next) - now))),
        );
  }
}, Effect.scoped);

export const Notify = Layer.effectDiscard(
  loop(startProgress()).pipe(
    Effect.catchCause((cause) => Effect.logWarning("Could not send notifications", cause)),
    Effect.repeat(Schedule.spaced(Duration.seconds(30))),
    Effect.forkScoped,
  ),
);
