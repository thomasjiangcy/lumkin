import { randomUUID } from "node:crypto";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Schema, Stream } from "effect";

import { turnFinished } from "@lumkin/api/events.ts";
import { HttpClient, HttpClientRequest } from "effect/http";
import { SqlClient } from "effect/sql";

import { Environments } from "#environment/environments.ts";
import { declineAsk, openAsk, openCards } from "#thread/asks.ts";
import { claimThread } from "#thread/claims.ts";
import { appendEvent, type NewEvent, readHistory } from "#thread/events.ts";
import { handOff } from "#thread/threads.ts";
import { addInput, takeInputs } from "#thread/queue.ts";
import { toListeners } from "#updates.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import * as LocalFiles from "#files/local.ts";
import { updateSetting } from "#settings.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import {
  eventAt,
  inNewDataDirectory,
  main,
  nothing,
  owner,
  ServerDatabase,
  side,
} from "./new-database.ts";
import { ServerForOne } from "./one-person.ts";

const TestServer = SignedInAsOwner.pipe(
  Layer.provideMerge(
    ServerForOne.pipe(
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

const startOn = Effect.fnUntraced(function* (seq: number) {
  const { status, body } = yield* start(yield* eventAt(seq));

  expect(status).toBe(200);

  return (yield* Schema.decodeUnknownEffect(Schema.Struct({ id: Schema.String }))(body)).id;
});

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

  yield* post(`/threads/${side}/messages`, message("Hi."));
  yield* takeInputs(Option.getOrThrow(yield* claimThread()));

  return main;
});

it.live("starts a thread on the owner's message, and on Lumkin's reply, in main", () =>
  Effect.gen(function* () {
    yield* aTurnInMain;

    const threads = [yield* startOn(1), yield* startOn(3)];

    expect(yield* read("main")).toMatchObject({ threads: threads.map((id) => ({ id })) });
  }).pipe(Effect.provide(TestServer)),
);

it.live("gives the thread a message already has", () =>
  Effect.gen(function* () {
    yield* aTurnInMain;

    expect(yield* startOn(3)).toBe(yield* startOn(3));
  }).pipe(Effect.provide(TestServer)),
);

it.live("refuses what isn't a message in main", () =>
  Effect.gen(function* () {
    yield* aTurnInMain;

    for (const seq of [2, 4, 99]) {
      expect(yield* start(yield* eventAt(seq))).toEqual({ status: 422, body: undefined });
    }
    expect((yield* start("one")).status).toBe(400);
  }).pipe(Effect.provide(TestServer)),
);

it.live("gives one message of a thread, and nothing that isn't one", () =>
  Effect.gen(function* () {
    yield* aTurnInMain;

    const found = yield* HttpClient.get(`/threads/main/messages/${yield* eventAt(3)}`);
    expect(yield* found.json).toMatchObject({ seq: 3, type: "model-responded" });

    for (const seq of [2, 4, 99]) {
      const path = `/threads/main/messages/${yield* eventAt(seq)}`;

      expect((yield* HttpClient.get(path)).status).toBe(404);
    }
    expect((yield* HttpClient.get("/threads/main/messages/3")).status).toBe(400);
  }).pipe(Effect.provide(TestServer)),
);

it.live("takes messages in the thread it starts", () =>
  Effect.gen(function* () {
    yield* aTurnInMain;
    const thread = yield* startOn(3);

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

const read = (threadId: string) =>
  Effect.flatMap(HttpClient.get(`/threads/${threadId}/events`), (response) => response.json);

it.live("lists main's threads, with their replies, the latest, and whether Lumkin is busy", () =>
  Effect.gen(function* () {
    const main = yield* aTurnInMain;
    yield* appendEvent(main, { type: turnFinished, data: { reason: "done" } });

    const booked = yield* startOn(3);
    yield* post(`/threads/${booked}/messages`, message("Book the 9:00."));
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
    expect(yield* read("main")).toMatchObject({ threads: [{ id: booked, working: true }] });

    yield* appendEvent(booking, responded([{ type: "text", text: "Booked." }]));
    yield* appendEvent(booking, { type: turnFinished, data: { reason: "done" } });
    expect(yield* read("main")).toMatchObject({
      threads: [{ id: booked, replies: 2, latest: "Booked.", working: false }],
    });

    yield* post(`/threads/${booked}/messages`, message("Cancel it."));
    yield* takeInputs(booking);
    yield* appendEvent(booking, responded([{ type: "text", text: "Sorry," }], "error"));
    yield* appendEvent(booking, { type: turnFinished, data: { reason: "failed" } });

    const staying = yield* startOn(1);
    yield* post(`/threads/${staying}/messages`, message("Where   to\nstay?"));

    expect(yield* read("main")).toMatchObject({
      threads: [
        {
          id: staying,
          parentEventId: yield* eventAt(1),
          replies: 1,
          latest: "Where   to\nstay?",
          working: true,
        },
        {
          id: booked,
          parentEventId: yield* eventAt(3),
          replies: 3,
          latest: "Cancel it.",
          working: false,
        },
      ],
    });
    expect(yield* read(booked)).toMatchObject({ threads: [] });
  }).pipe(Effect.provide(TestServer)),
);

it.live("marks how far the owner has read a thread, only ever further on", () =>
  Effect.gen(function* () {
    const main = yield* aTurnInMain;
    yield* appendEvent(main, { type: turnFinished, data: { reason: "done" } });
    const id = yield* startOn(3);
    yield* post(`/threads/${id}/messages`, message("Book the 9:00."));
    const thread = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(thread);
    const booked = yield* appendEvent(thread, responded([{ type: "text", text: "Booked." }]));

    expect(yield* read(id)).toMatchObject({ readUpTo: null });
    expect(yield* read("main")).toMatchObject({ threads: [{ id, unread: true }] });

    expect(yield* post(`/threads/${id}/read`, { upTo: booked.seq })).toMatchObject({ status: 204 });
    expect(yield* read(id)).toMatchObject({ readUpTo: booked.seq });
    expect(yield* read("main")).toMatchObject({ threads: [{ id, unread: false }] });

    yield* post(`/threads/${id}/read`, { upTo: booked.seq - 1 });
    expect(yield* read(id)).toMatchObject({ readUpTo: booked.seq });
    yield* post(`/threads/${id}/read`, { upTo: booked.seq + 100 });
    expect(yield* read(id)).toMatchObject({ readUpTo: booked.seq });

    yield* post(`/threads/${id}/messages`, message("And a hotel?"));
    yield* takeInputs(thread);
    expect(yield* read("main")).toMatchObject({ threads: [{ id, unread: false }] });
    yield* appendEvent(thread, responded([{ type: "text", text: "Found one." }]));
    expect(yield* read("main")).toMatchObject({ threads: [{ id, unread: true }] });

    expect(yield* post(`/threads/${nothing}/read`, { upTo: 1 })).toMatchObject({ status: 404 });
  }).pipe(Effect.provide(TestServer)),
);

it.live("says which threads wait for the owner to answer a card", () =>
  Effect.gen(function* () {
    const main = yield* aTurnInMain;
    yield* appendEvent(main, { type: turnFinished, data: { reason: "done" } });
    const id = yield* startOn(3);
    yield* post(`/threads/${id}/messages`, message("Check my calendar."));
    const thread = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(thread);

    expect(yield* read("main")).toMatchObject({ threads: [{ id, asking: false }] });

    yield* openAsk(thread.threadId, "call_1", { kind: "google" });
    expect(yield* read("main")).toMatchObject({
      threads: [{ id, working: true, asking: true }],
    });

    yield* declineAsk(thread.threadId, "call_1");
    expect(yield* read("main")).toMatchObject({ threads: [{ id, asking: false }] });
  }).pipe(Effect.provide(TestServer)),
);

it.live("reads an open card by its id until it's answered, and opens one of a kind at a time", () =>
  Effect.gen(function* () {
    const main = yield* aTurnInMain;
    yield* appendEvent(main, { type: turnFinished, data: { reason: "done" } });
    const id = yield* startOn(3);
    yield* post(`/threads/${id}/messages`, message("Check my calendar and the news."));
    const thread = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(thread);
    for (const toolCallId of ["call_1", "call_2", "call_3"]) {
      yield* appendEvent(thread, {
        type: "tool-started",
        data: { toolCallId, name: "settings__connect", arguments: {} },
      });
    }
    expect(yield* openAsk(thread.threadId, "call_1", { kind: "google" })).toBe(true);
    expect(yield* openAsk(thread.threadId, "call_2", { kind: "search" })).toBe(true);
    expect(yield* openAsk(thread.threadId, "call_3", { kind: "google" })).toBe(false);
    const idOf = (toolCallId: string) =>
      Effect.map(
        openCards(id),
        (cards) => cards.find(({ ask }) => ask.toolCallId === toolCallId)?.ask.id ?? nothing,
      );
    const ask = (id: string) =>
      Effect.flatMap(HttpClient.get(`/open-asks/${id}`), (response) =>
        Effect.map(response.status === 200 ? response.json : Effect.succeed(undefined), (body) => ({
          status: response.status,
          body,
        })),
      );
    const google = (id: string, toolCallId: string) => ({ id, toolCallId, kind: "google" });

    const first = yield* idOf("call_1");
    expect(yield* ask(first)).toEqual({
      status: 200,
      body: { thread: id, ask: google(first, "call_1") },
    });
    const second = yield* idOf("call_2");
    expect(yield* ask(second)).toEqual({
      status: 200,
      body: { thread: id, ask: { id: second, toolCallId: "call_2", kind: "search" } },
    });

    yield* declineAsk(thread.threadId, "call_1");
    expect(yield* ask(first)).toEqual({ status: 404, body: undefined });
    expect(yield* openAsk(thread.threadId, "call_3", { kind: "google" })).toBe(true);
    const third = yield* idOf("call_3");
    expect(yield* ask(third)).toEqual({
      status: 200,
      body: { thread: id, ask: google(third, "call_3") },
    });
    expect(yield* ask(nothing)).toEqual({ status: 404, body: undefined });
  }).pipe(Effect.provide(TestServer)),
);

it.live("hands the owner's message to a thread only from main, while its turn answers it", () =>
  Effect.gen(function* () {
    yield* post("/threads/main/messages", message("Find flights to Kyoto."));
    const main = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(main);

    const handed = yield* handOff(main.threadId, 1);
    expect(yield* handOff(main.threadId, 1)).toBe(handed);
    expect(yield* read(handed)).toMatchObject({ parent: { seq: 1 }, events: [] });
    expect(yield* read("main")).toMatchObject({
      threads: [{ id: handed, parentEventId: yield* eventAt(1), replies: 0, working: true }],
    });
    expect((yield* readHistory(handed)).map(({ seq }) => seq)).toEqual([1]);

    const why = (messageId: number, from = main.threadId) =>
      Effect.map(Effect.flip(handOff(from, messageId)), (error) =>
        error._tag === "CantHandOff" ? error.why : error._tag,
      );

    expect(yield* why(1, handed)).toBe("thread__reply works only in main.");
    expect(yield* why(99)).toBe("There's no message of the owner's with id 99.");

    yield* appendEvent(main, responded([{ type: "text", text: "On it." }]));
    yield* appendEvent(main, { type: turnFinished, data: { reason: "done" } });
    yield* post("/threads/main/messages", message("And a hotel."));
    yield* takeInputs(main);
    yield* appendEvent(main, responded([{ type: "text", text: "Gion." }]));
    yield* appendEvent(main, { type: turnFinished, data: { reason: "done" } });
    yield* post("/threads/main/messages", message("And a car."));
    yield* takeInputs(main);
    yield* startOn(7);

    expect(yield* why(4)).toBe("Message 4 was answered in an earlier turn.");
    expect(yield* why(7)).toBe("Message 7 has a thread already.");
  }).pipe(Effect.provide(TestServer)),
);

it.live("says which message a thread is on, and nothing for main", () =>
  Effect.gen(function* () {
    yield* aTurnInMain;
    const thread = yield* startOn(3);

    expect(yield* read(thread)).toMatchObject({ parent: { seq: 3 } });
    expect(yield* read("main")).toMatchObject({ parent: null });
  }).pipe(Effect.provide(TestServer)),
);

it.live("previews a long reply cut short, and a message of files by their names", () =>
  Effect.gen(function* () {
    const main = yield* aTurnInMain;
    yield* appendEvent(main, { type: turnFinished, data: { reason: "done" } });
    const long = yield* startOn(3);
    const files = yield* startOn(1);

    yield* post(`/threads/${long}/messages`, message("Kyoto ".repeat(200)));
    yield* addInput({
      threadId: files,
      data: {
        authorId: owner,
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

const takeTurns = Effect.fnUntraced(function* (thread: string, count: number) {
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
  events: Schema.Array(Schema.Struct({ seq: Schema.Int, type: Schema.String })),
  earlier: Schema.NullOr(Schema.Int),
});

const page = (path: string) =>
  HttpClient.get(path).pipe(
    Effect.flatMap((response) => response.json),
    Effect.flatMap(Schema.decodeUnknownEffect(Page)),
    Effect.map(({ events, ...rest }) => ({
      ...rest,
      from: events[0]?.seq,
      starts: events[0]?.type,
      to: events.at(-1)?.seq,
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
      (yield* HttpClient.get(`/threads/${nothing}/events/earlier?before=5&showSteps=true`)).status,
    ).toBe(404);
  }).pipe(Effect.provide(TestServer)),
);

it.live("opens a thread far enough back to show all that's unread", () =>
  Effect.gen(function* () {
    yield* takeTurns(side, 53);
    expect(yield* page(`/threads/${side}/events`)).toMatchObject({ from: 11, turns: 50 });

    yield* post(`/threads/${side}/read`, { upTo: 6 });
    expect(yield* page(`/threads/${side}/events`)).toMatchObject({ from: 5, turns: 52 });

    yield* post(`/threads/${side}/read`, { upTo: 160 });
    expect(yield* page(`/threads/${side}/events`)).toMatchObject({ from: 11, turns: 50 });
  }).pipe(Effect.provide(TestServer)),
);

it.live("sends steps without what they gave back or what's private to the model", () =>
  Effect.gen(function* () {
    yield* post("/threads/main/messages", message("What's in my notes?"));
    const claim = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(claim);
    const toolCall = {
      type: "toolCall" as const,
      id: "call-1",
      name: "workspace__shell",
      arguments: {},
    };
    const secret = { providerData: { openai: { encrypted: "private" } } };
    yield* appendEvent(claim, responded([{ ...toolCall, ...secret }], "toolUse"));
    yield* appendEvent(claim, {
      type: "tool-started",
      data: { toolCallId: "call-1", name: "workspace__shell", arguments: {} },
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
      `/threads/main/outputs/${yield* eventAt(finished.seq - 1)}`,
      `/threads/${side}/outputs/${finished.id}`,
      `/threads/main/outputs/${nothing}`,
    ]) {
      expect((yield* HttpClient.get(path)).status).toBe(404);
    }
  }).pipe(Effect.provide(TestServer)),
);

it.live("opens the file a step touched as it is now, and nothing else", () =>
  Effect.gen(function* () {
    const { forThread } = yield* Environments;
    const workspace = yield* forThread(main);
    const write = (text: string) =>
      workspace.writeFile("notes/trip 1.md", Stream.make(new TextEncoder().encode(text)));
    const open = (id: string, thread = "main") =>
      HttpClient.get(`/threads/${thread}/step-files/${id}`);

    yield* post("/threads/main/messages", message("Add the hotel to my notes."));
    const claim = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(claim);
    const finish = (toolCallId: string, file?: { readonly path: string }) =>
      appendEvent(claim, {
        type: "tool-finished",
        data: { toolCallId, content: [], isError: false, ...(file && { file }) },
      });
    const touched = yield* finish("call-1", { path: "notes/trip 1.md" });
    const ran = yield* finish("call-2");

    expect((yield* open(touched.id)).status).toBe(404);
    yield* write("One hotel.");
    yield* write("Two hotels.");

    const opened = yield* open(touched.id);
    expect(opened.status).toBe(200);
    expect(yield* opened.text).toBe("Two hotels.");
    expect(opened.headers).toMatchObject({
      "content-type": "text/markdown",
      "content-disposition": "attachment; filename*=UTF-8''trip%201.md",
      "content-security-policy": "sandbox; default-src 'none'",
      "cache-control": "private, no-store",
    });
    expect((yield* open(ran.id)).status).toBe(404);
    expect((yield* open(touched.id, side)).status).toBe(404);
    expect((yield* open(nothing)).status).toBe(404);
    const folder = yield* finish("call-3", { path: "notes" });
    expect((yield* open(folder.id)).status).toBe(404);
  }).pipe(Effect.provide(TestServer)),
);

it.live("opens a group's files from the group's own workspace", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`insert into external_threads
      (id, provider, external_id, audience, thread_id, workspace_id, blocked_at, created_at)
      values (${randomUUID()}, 'telegram', '-100', 'shared', ${side}, ${randomUUID()}, null, 0)`;
    const { forThread } = yield* Environments;
    for (const [thread, text] of [
      [main, "Mine."],
      [side, "Ours."],
    ] as const) {
      const { writeFile } = yield* forThread(thread);
      yield* writeFile("trip.md", Stream.make(new TextEncoder().encode(text)));
    }

    yield* post(`/threads/${side}/messages`, message("What's the plan?"));
    const claim = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(claim);
    const touched = yield* appendEvent(claim, {
      type: "tool-finished",
      data: { toolCallId: "call-1", content: [], isError: false, file: { path: "trip.md" } },
    });

    const opened = yield* HttpClient.get(`/threads/${side}/step-files/${touched.id}`);
    expect(yield* opened.text).toBe("Ours.");
  }).pipe(Effect.provide(TestServer)),
);

it.live("leaves finished turns' steps out unless they're shown, and keeps the running turn's", () =>
  Effect.gen(function* () {
    yield* post("/threads/main/messages", message("What's in my notes?"));
    const claim = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(claim);
    const call = {
      type: "toolCall" as const,
      id: "call-1",
      name: "workspace__shell",
      arguments: {},
    };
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

    yield* updateSetting("ui.show_steps", true);
    expect(yield* sent(thread)).toEqual([...all, ...running]);
  }).pipe(Effect.provide(TestServer)),
);
