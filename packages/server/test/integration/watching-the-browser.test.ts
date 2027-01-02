import { setTimeout } from "node:timers/promises";

import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Equal, Layer, Queue, Schema, Stream } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import type { FromBrowser, PageSize, ToBrowser } from "@lumkin/api/live.ts";
import { BrowserPages, OpenIn } from "#browser/pages.ts";
import type { Answer, Shown } from "#browser/rpcs.ts";
import type { Browser } from "#browser/running.ts";
import { Member } from "#member/member.ts";
import { Stopped } from "#programs.ts";
import { newSession } from "#login/sessions.ts";
import { openAsk } from "#thread/asks.ts";
import { handOverPage } from "#tools/browser.ts";
import { operatorId } from "#control/members.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { address, passing, TestServer } from "./machine-server.ts";
import { main, side } from "./new-database.ts";
import { machine } from "./online-machine.ts";

const site = "https://example.com/tables";
const picture = Uint8Array.of(1, 1, 0, 0, 0, 7);
const page: FromBrowser = {
  type: "page",
  address: site,
  doing: "tap",
  at: { x: 40, y: 80 },
  taken: false,
  canGoBack: false,
};
const phone = { width: 390, height: 640 };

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

const browserShowing = Effect.fnUntraced(function* (answer: Answer) {
  const told = yield* Queue.unbounded<ToBrowser | { taken: PageSize } | "handed back">();
  const left = yield* Deferred.make<void>();
  const gone = yield* Deferred.make<never, Stopped>();
  let isTaken = false;

  return {
    told: Queue.take(told),
    left: Deferred.await(left),
    stop: Deferred.fail(gone, new Stopped({ message: "It stopped with 1" })),
    open: () => Effect.succeed(answer),
    act: () => Effect.succeed(answer),
    watch: () =>
      Stream.make<ReadonlyArray<Shown>>(page, picture).pipe(
        Stream.concat(Stream.fromEffect(Deferred.await(gone))),
        Stream.ensuring(Deferred.succeed(left, undefined)),
      ),
    tell: (_: string, messages: ReadonlyArray<ToBrowser>) =>
      Effect.asVoid(Queue.offerAll(told, messages)),
    takeOver: (size: PageSize) => {
      isTaken = true;

      return Effect.asVoid(Queue.offer(told, { taken: size }));
    },
    handBack: () => {
      const back = isTaken ? { page: { id: "p1", address: site, title: "Tables" } } : null;

      isTaken = false;

      return Effect.as(Queue.offer(told, "handed back"), back);
    },
  };
});

const browser = browserShowing(seen);

const minutesPass = (minutes: number) =>
  Effect.andThen(
    TestClock.adjust("5 seconds"),
    Effect.promise(() => setTimeout(2)),
  ).pipe(Effect.repeat({ times: minutes * 12 }));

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
    expect(yield* browserIn(main)).toEqual({ address: site, taken: false });
    expect(yield* browserIn(side)).toBeNull();

    const watcher = yield* watching("main");
    const first = [yield* watcher.heard, yield* watcher.heard, yield* watcher.heard];
    expect(first).toEqual(
      expect.arrayContaining([page, picture, { type: "working", working: true, needsYou: false }]),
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

const returned = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql<{ readonly data: string }>`
    select data from events where type = 'browser-returned'
    union all select data from queue where kind = 'browser-returned'
  `;
});

it.live("lets them take over and type, and tells Lumkin once when they hand it back", () =>
  Effect.gen(function* () {
    const shown = yield* browser;
    yield* connect(shown);
    yield* openPage;
    const watcher = yield* watching("main");
    yield* watcher.heard;

    yield* watcher.say({ type: "take-over", size: phone });
    expect(yield* shown.told).toEqual({ taken: phone });
    yield* Effect.repeat(Effect.andThen(passing, browserIn(main)), {
      until: (now) => Equal.equals(now, { address: site, taken: true }),
    });

    const words = { type: "write", field: "f1", text: "a secret nobody keeps" } as const;
    yield* watcher.say(words);
    yield* watcher.say({ type: "hand-back" });
    yield* watcher.say({ type: "hand-back" });
    expect(yield* shown.told).toEqual(words);
    expect(yield* shown.told).toBe("handed back");
    expect(yield* shown.told).toBe("handed back");
    yield* Effect.repeat(Effect.andThen(passing, returned), {
      until: (rows) => rows.length > 0,
    });

    expect(yield* browserIn(main)).toEqual({ address: site, taken: false });
    const rows = yield* returned;
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]?.data ?? "")).toEqual({
      page: { id: "p1", address: site, title: "Tables" },
    });
    expect(JSON.stringify(rows)).not.toContain("secret");
  }).pipe(Effect.scoped, Effect.provide(Watched)),
);

it.live("keeps the page open for them for half an hour after they last did something", () =>
  Effect.gen(function* () {
    const shown = yield* browser;
    yield* connect(shown);
    yield* openPage;
    const watcher = yield* watching("main");
    yield* watcher.heard;
    yield* watcher.say({ type: "take-over", size: phone });
    yield* Effect.repeat(Effect.andThen(passing, browserIn(main)), {
      until: (now) => Equal.equals(now, { address: site, taken: true }),
    });
    yield* watcher.close;
    yield* shown.left;

    yield* minutesPass(25);
    expect(yield* browserIn(main)).toEqual({ address: site, taken: true });
    yield* minutesPass(6);
    expect(yield* browserIn(main)).toBeNull();
  }).pipe(Effect.scoped, Effect.provide(Watched)),
);

const card = {
  kind: "hand-over",
  message: "To book a table for Friday.",
  needs: "sign-in",
  site: "example.com",
};

const askThem = Effect.fnUntraced(function* (toolCallId: string) {
  const { asking, result } = yield* handOverPage
    .run(
      { page: "p1", needs: "sign-in", reason: card.message },
      { threadId: main, callId: toolCallId },
    )
    .pipe(
      Effect.flip,
      Effect.flatMap((error) =>
        error._tag === "AskOwner" ? Effect.succeed(error) : Effect.die(error.message),
      ),
    );

  expect(result).toContain("leave the browser alone");
  yield* openAsk(main, toolCallId, asking);
});

const Asks = Schema.Struct({ asks: Schema.Array(Schema.Unknown) });
const asks = HttpClient.get(`/threads/${main}/events`).pipe(
  Effect.flatMap(HttpClientResponse.schemaBodyJson(Asks)),
  Effect.map((thread) => thread.asks),
);
const queued = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly kind: string; readonly data: string }>`
    select kind, data from queue where kind in ('card-answer', 'browser-returned')
      and data ->> '$.answered.connected.kind' is null order by rowid
  `;

  return rows.map(({ kind, data }) => ({ kind, data: JSON.parse(data) }));
});

it.live("asks them to sign in, and closes the card once they've handed the page back", () =>
  Effect.gen(function* () {
    const shown = yield* browser;
    yield* connect(shown);
    yield* openPage;
    yield* askThem("first");
    yield* askThem("again");
    expect(yield* asks).toEqual([expect.objectContaining({ ...card, toolCallId: "again" })]);

    const watcher = yield* watching("main");
    const first = [yield* watcher.heard, yield* watcher.heard, yield* watcher.heard];
    expect(first).toContainEqual({ type: "working", working: true, needsYou: true });

    yield* watcher.say({ type: "take-over", size: phone });
    yield* watcher.say({ type: "hand-back" });
    yield* Effect.repeat(Effect.andThen(passing, returned), { until: (rows) => rows.length > 0 });

    expect(yield* asks).toEqual([]);
    expect(yield* queued).toEqual([
      {
        kind: "card-answer",
        data: {
          answered: expect.objectContaining({ toolCallId: "first", answer: "declined" }),
          quiet: true,
        },
      },
      {
        kind: "card-answer",
        data: {
          answered: expect.objectContaining({ toolCallId: "again", answer: "connected" }),
          quiet: true,
        },
      },
      { kind: "browser-returned", data: { page: { id: "p1", address: site, title: "Tables" } } },
    ]);
  }).pipe(Effect.scoped, Effect.provide(Watched)),
);

it.live("keeps the page for half an hour, and has it opened again when they come later", () =>
  Effect.gen(function* () {
    const shown = yield* browser;
    yield* connect(shown);
    yield* openPage;
    yield* askThem("call");

    yield* minutesPass(25);
    expect(yield* browserIn(main)).toEqual({ address: site, taken: false });
    yield* minutesPass(12);
    expect(yield* browserIn(main)).toBeNull();
    expect(yield* asks).toHaveLength(1);

    const watcher = yield* watching("main");
    expect(yield* watcher.heard).toEqual({ type: "reopening" });
    expect(yield* asks).toEqual([]);
    const [answer] = yield* queued;
    expect(answer?.data.quiet).toBeUndefined();
    expect(answer?.data.answered.result).toContain("the page had closed");

    yield* openPage;
    const next = [yield* watcher.heard, yield* watcher.heard, yield* watcher.heard];
    expect(next).toEqual(expect.arrayContaining([page, picture]));
  }).pipe(Effect.scoped, Effect.provide(Watched)),
);

it.live("doesn't ask when the page is somewhere they can't reach it", () =>
  Effect.gen(function* () {
    yield* connect(yield* browserShowing({ ...seen, watchable: false }));
    yield* openPage;
    const error = yield* Effect.flip(
      handOverPage.run(
        { page: "p1", needs: "code", reason: card.message },
        { threadId: main, callId: "call" },
      ),
    );

    expect(error).toMatchObject({
      _tag: "ToolFailed",
      message: expect.stringContaining("This page is open on optiplex, where they can't use it."),
    });
  }).pipe(Effect.scoped, Effect.provide(Watched)),
);

it.live("goes on with a site that refused Lumkin, once they've been on the page themselves", () =>
  Effect.gen(function* () {
    let refused = true;
    const shown = yield* browser;
    const answer = () => Effect.succeed({ ...seen, seen: { ...seen.seen, refused } });
    yield* connect({ ...shown, open: answer, act: answer });
    yield* openPage;
    const { act } = yield* BrowserPages;
    const { id } = yield* Member;
    const tap = Effect.result(
      act(new OpenIn({ threadId: main, memberId: id }), "p1", [{ do: "back" }]),
    );

    expect(yield* tap).toMatchObject({ _tag: "Failure", failure: { _tag: "HeldBack" } });
    yield* askThem("call");
    const watcher = yield* watching("main");
    yield* watcher.heard;
    yield* watcher.say({ type: "take-over", size: phone });
    yield* watcher.say({ type: "hand-back" });
    yield* Effect.repeat(Effect.andThen(passing, returned), { until: (rows) => rows.length > 0 });
    refused = false;
    yield* minutesPass(1);
    expect(yield* tap).toMatchObject({ _tag: "Success" });
  }).pipe(Effect.scoped, Effect.provide(Watched)),
);
