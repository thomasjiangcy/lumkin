import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Schema } from "effect";

import { turnFinished } from "@lumkin/api/events.ts";
import { HttpClient, HttpClientRequest } from "effect/http";

import { declineAsk, openAsk } from "#thread/asks.ts";
import { claimThread } from "#thread/claims.ts";
import { appendEvent, type NewEvent, readHistory } from "#thread/events.ts";
import { handOff } from "#thread/threads.ts";
import { addInput, takeInputs } from "#thread/queue.ts";
import { toListeners } from "#updates.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import * as LocalFiles from "#files/local.ts";
import { Server } from "#server.ts";
import { changeSetting } from "#settings.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { inNewDataDirectory, ServerDatabase } from "./new-database.ts";

const TestServer = SignedInAsOwner.pipe(
  Layer.provideMerge(
    Server.pipe(
      Layer.provideMerge(NodeHttpServer.layerTest),
      Layer.provideMerge(
        Layer.mergeAll(
          inNewDataDirectory(Layer.merge(ServerDatabase, LocalFiles.layer)),
          inProcess,
          toListeners,
          toWorkers,
        ),
      ),
    ),
  ),
);

const post = (url: string, body: unknown) =>
  HttpClientRequest.post(url).pipe(
    HttpClientRequest.bodyJsonUnsafe(body),
    HttpClient.execute,
    Effect.flatMap((response) =>
      Effect.map(response.status === 200 ? response.json : Effect.succeed(undefined), (body) => ({
        status: response.status,
        body,
      })),
    ),
  );

const start = (parentEventId: unknown) => post("/threads", { parentEventId });

const message = (text: string) => ({ content: [{ type: "text", text }] });

type Responded = Extract<NewEvent, { type: "model-responded" }>;

const responded = (
  content: Responded["data"]["content"],
  stopReason: Responded["data"]["stopReason"] = "stop",
): Responded => ({
  type: "model-responded",
  data: {
    api: "test",
    provider: "test",
    model: "test",
    content,
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    stopReason,
  },
});

const aTurnInMain = Effect.gen(function* () {
  yield* post("/threads/main/messages", message("Plan a trip to Kyoto."));
  const main = Option.getOrThrow(yield* claimThread());
  yield* takeInputs(main);
  yield* appendEvent(
    main,
    responded([{ type: "toolCall", id: "call-1", name: "calendar", arguments: {} }]),
  );
  yield* appendEvent(main, responded([{ type: "text", text: "Where would you like to start?" }]));

  yield* post("/threads/2/messages", message("Hi."));
  yield* takeInputs(Option.getOrThrow(yield* claimThread()));

  return main;
});

it.live("starts a thread on the owner's message, and on Lumkin's reply, in main", () =>
  Effect.gen(function* () {
    yield* aTurnInMain;

    expect(yield* start(1)).toEqual({ status: 200, body: { id: 3 } });
    expect(yield* start(3)).toEqual({ status: 200, body: { id: 4 } });
  }).pipe(Effect.provide(TestServer)),
);

it.live("gives the thread a message already has", () =>
  Effect.gen(function* () {
    yield* aTurnInMain;

    expect(yield* start(3)).toEqual({ status: 200, body: { id: 3 } });
    expect(yield* start(3)).toEqual({ status: 200, body: { id: 3 } });
  }).pipe(Effect.provide(TestServer)),
);

it.live("refuses what isn't a message in main", () =>
  Effect.gen(function* () {
    yield* aTurnInMain;

    for (const eventId of [2, 4, 99]) {
      expect(yield* start(eventId)).toEqual({ status: 422, body: undefined });
    }
    expect((yield* start("one")).status).toBe(400);
  }).pipe(Effect.provide(TestServer)),
);

it.live("gives one message of a thread, and nothing that isn't one", () =>
  Effect.gen(function* () {
    yield* aTurnInMain;

    const found = yield* HttpClient.get("/threads/main/messages/3");
    expect(yield* found.json).toMatchObject({ id: 3, type: "model-responded" });

    for (const path of ["/threads/main/messages/2", "/threads/main/messages/4"]) {
      expect((yield* HttpClient.get(path)).status).toBe(404);
    }
    expect((yield* HttpClient.get("/threads/main/messages/99")).status).toBe(404);
  }).pipe(Effect.provide(TestServer)),
);

it.live("takes messages in the thread it starts", () =>
  Effect.gen(function* () {
    yield* aTurnInMain;
    const thread = 3;
    expect(yield* start(3)).toEqual({ status: 200, body: { id: thread } });

    expect((yield* post(`/threads/${thread}/messages`, message("Where to stay?"))).status).toBe(
      202,
    );

    const read = yield* Effect.flatMap(
      HttpClient.get(`/threads/${thread}/events`),
      (response) => response.json,
    );
    expect(read).toMatchObject({ events: [], waiting: [message("Where to stay?")] });
  }).pipe(Effect.provide(TestServer)),
);

const read = (threadId: number | "main") =>
  Effect.flatMap(HttpClient.get(`/threads/${threadId}/events`), (response) => response.json);

it.live("lists main's threads, with their replies, the latest, and whether Lumkin is busy", () =>
  Effect.gen(function* () {
    const main = yield* aTurnInMain;
    yield* appendEvent(main, { type: turnFinished, data: { reason: "done" } });

    expect(yield* start(3)).toEqual({ status: 200, body: { id: 3 } });
    yield* post("/threads/3/messages", message("Book the 9:00."));
    const booking = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(booking);
    yield* appendEvent(
      booking,
      responded(
        [
          { type: "text", text: "Checking." },
          { type: "toolCall", id: "call-2", name: "book", arguments: {} },
        ],
        "toolUse",
      ),
    );
    expect(yield* read("main")).toMatchObject({ threads: [{ id: 3, working: true }] });

    yield* appendEvent(booking, responded([{ type: "text", text: "Booked." }]));
    yield* appendEvent(booking, { type: turnFinished, data: { reason: "done" } });
    expect(yield* read("main")).toMatchObject({
      threads: [{ id: 3, replies: 2, latest: "Booked.", working: false }],
    });

    yield* post("/threads/3/messages", message("Cancel it."));
    yield* takeInputs(booking);
    yield* appendEvent(booking, responded([{ type: "text", text: "Sorry," }], "error"));
    yield* appendEvent(booking, { type: turnFinished, data: { reason: "failed" } });

    yield* start(1);
    yield* post("/threads/4/messages", message("Where   to\nstay?"));

    expect(yield* read("main")).toMatchObject({
      threads: [
        { id: 4, parentEventId: 1, replies: 1, latest: "Where   to\nstay?", working: true },
        { id: 3, parentEventId: 3, replies: 3, latest: "Cancel it.", working: false },
      ],
    });
    expect(yield* read(3)).toMatchObject({ threads: [] });
  }).pipe(Effect.provide(TestServer)),
);

it.live("marks how far the owner has read a thread, only ever further on", () =>
  Effect.gen(function* () {
    const main = yield* aTurnInMain;
    yield* appendEvent(main, { type: turnFinished, data: { reason: "done" } });
    yield* start(3);
    yield* post("/threads/3/messages", message("Book the 9:00."));
    const thread = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(thread);
    const booked = yield* appendEvent(thread, responded([{ type: "text", text: "Booked." }]));

    expect(yield* read(3)).toMatchObject({ readUpTo: null });
    expect(yield* read("main")).toMatchObject({ threads: [{ id: 3, unread: true }] });

    expect(yield* post("/threads/3/read", { upTo: booked.id })).toMatchObject({ status: 204 });
    expect(yield* read(3)).toMatchObject({ readUpTo: booked.id });
    expect(yield* read("main")).toMatchObject({ threads: [{ id: 3, unread: false }] });

    yield* post("/threads/3/read", { upTo: booked.id - 1 });
    expect(yield* read(3)).toMatchObject({ readUpTo: booked.id });
    yield* post("/threads/3/read", { upTo: booked.id + 100 });
    expect(yield* read(3)).toMatchObject({ readUpTo: booked.id });

    yield* post("/threads/3/messages", message("And a hotel?"));
    yield* takeInputs(thread);
    expect(yield* read("main")).toMatchObject({ threads: [{ id: 3, unread: false }] });
    yield* appendEvent(thread, responded([{ type: "text", text: "Found one." }]));
    expect(yield* read("main")).toMatchObject({ threads: [{ id: 3, unread: true }] });

    expect(yield* post("/threads/9/read", { upTo: 1 })).toMatchObject({ status: 404 });
  }).pipe(Effect.provide(TestServer)),
);

it.live("says which threads wait for the owner to answer a card", () =>
  Effect.gen(function* () {
    const main = yield* aTurnInMain;
    yield* appendEvent(main, { type: turnFinished, data: { reason: "done" } });
    yield* start(3);
    yield* post("/threads/3/messages", message("Check my calendar."));
    const thread = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(thread);

    expect(yield* read("main")).toMatchObject({ threads: [{ id: 3, asking: false }] });

    yield* openAsk(thread.threadId, "call_1", { kind: "google" });
    expect(yield* read("main")).toMatchObject({
      threads: [{ id: 3, working: true, asking: true }],
    });

    yield* declineAsk(thread.threadId, "call_1");
    expect(yield* read("main")).toMatchObject({ threads: [{ id: 3, asking: false }] });
  }).pipe(Effect.provide(TestServer)),
);

it.live("reads an open card by its id until it's answered, and opens one of a kind at a time", () =>
  Effect.gen(function* () {
    const main = yield* aTurnInMain;
    yield* appendEvent(main, { type: turnFinished, data: { reason: "done" } });
    yield* start(3);
    yield* post("/threads/3/messages", message("Check my calendar and the news."));
    const thread = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(thread);
    expect(yield* openAsk(thread.threadId, "call_1", { kind: "google" })).toBe(true);
    expect(yield* openAsk(thread.threadId, "call_2", { kind: "search" })).toBe(true);
    expect(yield* openAsk(thread.threadId, "call_3", { kind: "google" })).toBe(false);
    const ask = (id: number) =>
      Effect.flatMap(HttpClient.get(`/open-asks/${id}`), (response) =>
        Effect.map(response.status === 200 ? response.json : Effect.succeed(undefined), (body) => ({
          status: response.status,
          body,
        })),
      );
    const google = (toolCallId: string) => ({ toolCallId, kind: "google" });

    expect(yield* ask(1)).toEqual({ status: 200, body: { thread: 3, asks: [google("call_1")] } });
    expect(yield* ask(2)).toEqual({
      status: 200,
      body: { thread: 3, asks: [{ toolCallId: "call_2", kind: "search" }] },
    });

    yield* declineAsk(thread.threadId, "call_1");
    expect(yield* ask(1)).toEqual({ status: 404, body: undefined });
    expect(yield* openAsk(thread.threadId, "call_3", { kind: "google" })).toBe(true);
    expect(yield* ask(3)).toEqual({ status: 200, body: { thread: 3, asks: [google("call_3")] } });
    expect(yield* ask(9)).toEqual({ status: 404, body: undefined });
  }).pipe(Effect.provide(TestServer)),
);

it.live("hands the owner's message to a thread only from main, while its turn answers it", () =>
  Effect.gen(function* () {
    yield* post("/threads/main/messages", message("Find flights to Kyoto."));
    const main = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(main);

    const handed = yield* handOff(main.threadId, 1);
    expect(yield* handOff(main.threadId, 1)).toBe(handed);
    expect(yield* read(handed)).toMatchObject({ parent: { id: 1 }, events: [] });
    expect(yield* read("main")).toMatchObject({
      threads: [{ id: handed, parentEventId: 1, replies: 0, working: true }],
    });
    expect((yield* readHistory(handed)).map(({ id }) => id)).toEqual([1]);

    const why = (messageId: number, from = main.threadId) =>
      Effect.map(Effect.flip(handOff(from, messageId)), (error) =>
        error._tag === "CantHandOff" ? error.why : error._tag,
      );

    expect(yield* why(1, handed)).toBe("reply_in_thread works only in main.");
    expect(yield* why(99)).toBe("There's no message of the owner's with id 99.");

    yield* appendEvent(main, responded([{ type: "text", text: "On it." }]));
    yield* appendEvent(main, { type: turnFinished, data: { reason: "done" } });
    yield* post("/threads/main/messages", message("And a hotel."));
    yield* takeInputs(main);
    yield* appendEvent(main, responded([{ type: "text", text: "Gion." }]));
    yield* appendEvent(main, { type: turnFinished, data: { reason: "done" } });
    yield* post("/threads/main/messages", message("And a car."));
    yield* takeInputs(main);
    yield* start(7);

    expect(yield* why(4)).toBe("Message 4 was answered in an earlier turn.");
    expect(yield* why(7)).toBe("Message 7 has a thread already.");
  }).pipe(Effect.provide(TestServer)),
);

it.live("says which message a thread is on, and nothing for main", () =>
  Effect.gen(function* () {
    yield* aTurnInMain;
    yield* start(3);

    expect(yield* read(3)).toMatchObject({ parent: { id: 3 } });
    expect(yield* read("main")).toMatchObject({ parent: null });
  }).pipe(Effect.provide(TestServer)),
);

it.live("previews a long reply cut short, and a message of files by their names", () =>
  Effect.gen(function* () {
    const main = yield* aTurnInMain;
    yield* appendEvent(main, { type: turnFinished, data: { reason: "done" } });
    yield* start(3);
    yield* start(1);

    yield* post("/threads/3/messages", message("Kyoto ".repeat(200)));
    yield* addInput({
      threadId: 4,
      data: {
        authorId: 1,
        content: [
          {
            type: "file",
            hash: "a".repeat(64),
            mediaType: "image/jpeg",
            size: 1,
            name: "ryokan.jpg",
          },
        ],
      },
    });
    const { threads } = yield* Effect.flatMap(read("main"), Schema.decodeUnknownEffect(Listed));

    expect(threads.map(({ latest }) => latest)).toEqual([
      "ryokan.jpg",
      `${"Kyoto ".repeat(200).slice(0, 999)}…`,
    ]);
  }).pipe(Effect.provide(TestServer)),
);

const Listed = Schema.Struct({
  threads: Schema.Array(Schema.Struct({ latest: Schema.NullOr(Schema.String) })),
});

const takeTurns = Effect.fnUntraced(function* (thread: number | "main", count: number) {
  yield* post(`/threads/${thread}/messages`, message("Hi."));
  const claim = Option.getOrThrow(yield* claimThread());

  for (let turn = 1; turn <= count; turn++) {
    yield* post(`/threads/${thread}/messages`, message(`Question ${turn}`));
    yield* takeInputs(claim);
    yield* appendEvent(claim, responded([{ type: "text", text: `Answer ${turn}` }]));
    yield* appendEvent(claim, { type: turnFinished, data: { reason: "done" } });
  }

  return claim;
});

const Page = Schema.Struct({
  events: Schema.Array(Schema.Struct({ id: Schema.Int, type: Schema.String })),
  earlier: Schema.NullOr(Schema.Int),
});

const page = (path: string) =>
  HttpClient.get(path).pipe(
    Effect.flatMap((response) => response.json),
    Effect.flatMap(Schema.decodeUnknownEffect(Page)),
    Effect.map(({ events, ...rest }) => ({
      ...rest,
      from: events[0]?.id,
      starts: events[0]?.type,
      to: events.at(-1)?.id,
      turns: events.filter(({ type }) => type === turnFinished).length,
    })),
  );

it.live("opens on the latest turns, and gives the earlier ones in whole turns", () =>
  Effect.gen(function* () {
    const main = yield* takeTurns("main", 53);
    const latest = yield* page("/threads/main/events");

    expect(latest).toEqual({ earlier: 11, from: 11, starts: "input", to: 160, turns: 50 });
    expect(yield* page("/threads/main/events/earlier?before=158&showSteps=true")).toEqual({
      earlier: 8,
      from: 8,
      starts: "input",
      to: 157,
      turns: 50,
    });
    expect(yield* page("/threads/main/events/earlier?before=11&showSteps=true")).toEqual({
      earlier: null,
      from: 1,
      starts: "input",
      to: 10,
      turns: 3,
    });
    expect(yield* page("/threads/main/events/earlier?before=1&showSteps=true")).toMatchObject({
      earlier: null,
      turns: 0,
    });

    yield* post("/threads/main/messages", message("And now?"));
    yield* takeInputs(main);
    expect(yield* page("/threads/main/events")).toMatchObject({ from: 11, to: 161, turns: 50 });
    expect(yield* page("/threads/main/events?after=160")).toMatchObject({ from: 161, to: 161 });

    expect(
      (yield* HttpClient.get("/threads/99/events/earlier?before=5&showSteps=true")).status,
    ).toBe(404);
  }).pipe(Effect.provide(TestServer)),
);

it.live("opens a thread far enough back to show all that's unread", () =>
  Effect.gen(function* () {
    yield* takeTurns(2, 53);
    expect(yield* page("/threads/2/events")).toMatchObject({ from: 11, turns: 50 });

    yield* post("/threads/2/read", { upTo: 6 });
    expect(yield* page("/threads/2/events")).toMatchObject({ from: 5, turns: 52 });

    yield* post("/threads/2/read", { upTo: 160 });
    expect(yield* page("/threads/2/events")).toMatchObject({ from: 11, turns: 50 });
  }).pipe(Effect.provide(TestServer)),
);

it.live("sends steps without what they gave back or what's private to the model", () =>
  Effect.gen(function* () {
    yield* post("/threads/main/messages", message("What's in my notes?"));
    const claim = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(claim);
    const toolCall = { type: "toolCall" as const, id: "call-1", name: "shell", arguments: {} };
    const secret = { providerData: { openai: { encrypted: "private" } } };
    yield* appendEvent(claim, responded([{ ...toolCall, ...secret }], "toolUse"));
    yield* appendEvent(claim, {
      type: "tool-started",
      data: { toolCallId: "call-1", name: "shell", arguments: {} },
    });
    const content = [{ type: "text" as const, text: "trip.md" }];
    const finished = yield* appendEvent(claim, {
      type: "tool-finished",
      data: { toolCallId: "call-1", content, isError: false },
    });

    const sent = yield* Effect.flatMap(
      HttpClient.get("/threads/main/events"),
      (response) => response.json,
    );
    expect(sent).toMatchObject({
      events: [
        { type: "input" },
        { type: "model-responded" },
        { type: "tool-started" },
        { type: "tool-finished" },
      ],
    });
    expect(JSON.stringify(sent)).not.toMatch(/private|trip\.md/);

    const output = yield* HttpClient.get(`/threads/main/outputs/${finished.id}`);
    expect(yield* output.json).toEqual({ content });
    for (const path of [
      `/threads/main/outputs/${finished.id - 1}`,
      `/threads/2/outputs/${finished.id}`,
      "/threads/main/outputs/99",
    ]) {
      expect((yield* HttpClient.get(path)).status).toBe(404);
    }
  }).pipe(Effect.provide(TestServer)),
);

it.live("leaves finished turns' steps out unless they're shown, and keeps the running turn's", () =>
  Effect.gen(function* () {
    yield* post("/threads/main/messages", message("What's in my notes?"));
    const claim = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(claim);
    const call = { type: "toolCall" as const, id: "call-1", name: "shell", arguments: {} };
    const look = responded([{ type: "text", text: "Let me look." }, call], "toolUse");
    yield* appendEvent(claim, look);
    yield* appendEvent(claim, {
      type: "tool-finished",
      data: { toolCallId: "call-1", content: [], isError: false },
    });
    yield* appendEvent(claim, responded([{ type: "text", text: "A trip." }]));
    yield* appendEvent(claim, { type: turnFinished, data: { reason: "done" } });
    yield* post("/threads/main/messages", message("And now?"));
    yield* takeInputs(claim);
    yield* appendEvent(claim, look);

    const all = ["input", "model-responded", "tool-finished", "model-responded", turnFinished];
    const running = ["input", "model-responded"];
    const sent = (path: string) =>
      HttpClient.get(path).pipe(
        Effect.flatMap((response) => response.json),
        Effect.flatMap(Schema.decodeUnknownEffect(Page)),
        Effect.map(({ events }) => events.map(({ type }) => type)),
      );
    const thread = "/threads/main/events";

    expect(yield* sent(thread)).toEqual(["input", "model-responded", turnFinished, ...running]);
    expect(yield* sent(`${thread}?after=1`)).toEqual([...all.slice(1), ...running]);
    expect(yield* sent(`${thread}/earlier?before=6&showSteps=false`)).toEqual([
      "input",
      "model-responded",
      turnFinished,
    ]);
    expect(yield* sent(`${thread}/earlier?before=6&showSteps=true`)).toEqual(all);

    yield* changeSetting("ui.show_steps", true);
    expect(yield* sent(thread)).toEqual([...all, ...running]);
  }).pipe(Effect.provide(TestServer)),
);
