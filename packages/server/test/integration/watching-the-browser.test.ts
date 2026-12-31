import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Layer, Queue, Schema, Stream } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import type { FromBrowser, FromWatcher } from "@lumkin/api/live.ts";
import { BrowserPages, OpenIn } from "#browser/pages.ts";
import type { Answer, Shown } from "#browser/rpcs.ts";
import type { Browser } from "#browser/running.ts";
import { Member } from "#member/member.ts";
import { Stopped } from "#programs.ts";
import { newSession } from "#login/sessions.ts";
import { operatorId } from "#control/members.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { address, TestServer } from "./machine-server.ts";
import { main, side } from "./new-database.ts";
import { machine } from "./online-machine.ts";

const site = "https://example.com/tables";
const picture = Uint8Array.of(1, 1, 0, 0, 0, 7);
const page: FromBrowser = { type: "page", address: site, doing: "tap", at: { x: 40, y: 80 } };

const seen: Answer = {
  seen: {
    type: "seen",
    page: "p1",
    address: site,
    title: "Tables",
    contents: "Tables",
    picture: undefined,
    refused: false,
    missing: [],
    notDone: undefined,
  },
  open: [{ id: "p1", address: site, title: "Tables" }],
  watchable: true,
};

const browser = Effect.gen(function* () {
  const told = yield* Queue.unbounded<FromWatcher>();
  const left = yield* Deferred.make<void>();
  const gone = yield* Deferred.make<never, Stopped>();

  return {
    told: Queue.take(told),
    left: Deferred.await(left),
    stop: Deferred.fail(gone, new Stopped({ message: "It stopped with 1" })),
    open: () => Effect.succeed(seen),
    act: () => Effect.succeed(seen),
    watch: () =>
      Stream.make<ReadonlyArray<Shown>>(page, picture).pipe(
        Stream.concat(Stream.fromEffect(Deferred.await(gone))),
        Stream.ensuring(Deferred.succeed(left, undefined)),
      ),
    tell: (_: string, message: FromWatcher) => Effect.asVoid(Queue.offer(told, message)),
  };
});

const connect = (shown: Browser) =>
  Effect.andThen(TestClock.adjust("1 day"), machine("optiplex", { browser: shown }));

const openPage = Effect.gen(function* () {
  const { open } = yield* BrowserPages;
  const { id } = yield* Member;

  yield* open(
    new OpenIn({ threadId: main, memberId: id }),
    { address: site, timeZone: "UTC", locale: "en" },
    undefined,
  );
});

const BrowserIn = Schema.Struct({ browser: Schema.Unknown });

const browserIn = (thread: string) =>
  HttpClient.get(`/threads/${thread}/events`).pipe(
    Effect.flatMap(HttpClientResponse.schemaBodyJson(BrowserIn)),
    Effect.map(({ browser }) => browser),
  );

const watching = Effect.fnUntraced(function* (
  thread: string,
  { origin = "http://localhost", signedIn = true } = {},
) {
  const cookie = signedIn
    ? `__Host-lumkin_session=${yield* newSession(yield* operatorId)}`
    : "nothing";
  const heard = yield* Queue.unbounded<unknown>();
  const url = `${yield* address}/threads/${thread}/browser`;
  const socket = yield* Effect.acquireRelease(
    Effect.sync(() => new WebSocket(url, { headers: { cookie, origin } })),
    (socket) => Effect.sync(() => socket.close()),
  );

  socket.binaryType = "arraybuffer";
  socket.addEventListener("message", ({ data }) =>
    Queue.offerUnsafe(heard, typeof data === "string" ? JSON.parse(data) : new Uint8Array(data)),
  );
  socket.addEventListener("close", ({ code }) => Queue.offerUnsafe(heard, { closed: code }));

  return {
    heard: Queue.take(heard),
    close: Effect.sync(() => socket.close()),
    say: (message: unknown) => Effect.sync(() => socket.send(JSON.stringify(message))),
  };
});

const Watched = SignedInAsOwner.pipe(Layer.provideMerge(TestServer));

it.live("shows a machine's browser to the person whose conversation it's in", () =>
  Effect.gen(function* () {
    const shown = yield* browser;
    yield* connect(shown);

    expect(yield* browserIn(main)).toBeNull();
    yield* openPage;
    expect(yield* browserIn(main)).toEqual({ address: site });
    expect(yield* browserIn(side)).toBeNull();

    const watcher = yield* watching("main");
    const first = [yield* watcher.heard, yield* watcher.heard, yield* watcher.heard];
    expect(first).toEqual(
      expect.arrayContaining([page, picture, { type: "working", working: true }]),
    );

    yield* watcher.say({ type: "drew", frame: 7 });
    yield* watcher.say({ type: "tap", x: 1, y: 1 });
    yield* watcher.say({ type: "start-over" });
    expect(yield* shown.told).toEqual({ type: "drew", frame: 7 });
    expect(yield* shown.told).toEqual({ type: "start-over" });

    yield* watcher.close;
    yield* shown.left;
  }).pipe(Effect.scoped, Effect.provide(Watched)),
);

it.live("stops showing it when the browser stops", () =>
  Effect.gen(function* () {
    const shown = yield* browser;
    yield* connect(shown);
    yield* openPage;

    const watcher = yield* watching("main");
    yield* Effect.repeat(watcher.heard, { times: 2 });
    yield* shown.stop;
    expect(yield* watcher.heard).toEqual({ closed: 1000 });
  }).pipe(Effect.scoped, Effect.provide(Watched)),
);

it.live("has nothing to show without a page, a sign-in, or this Lumkin's own page", () =>
  Effect.gen(function* () {
    const shown = yield* browser;
    yield* connect(shown);

    expect(yield* (yield* watching("main")).heard).toEqual({ closed: 4404 });
    yield* openPage;
    expect(yield* (yield* watching(side)).heard).toEqual({ closed: 4404 });
    expect(yield* (yield* watching("main", { signedIn: false })).heard).toEqual({ closed: 1006 });
    expect(yield* (yield* watching("main", { origin: "https://example.com" })).heard).toEqual({
      closed: 1006,
    });
  }).pipe(Effect.scoped, Effect.provide(Watched)),
);
