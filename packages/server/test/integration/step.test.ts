import { expect, it } from "@effect/vitest";
import {
  Clock,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Layer,
  Option,
  Ref,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { claimThread, releaseClaim } from "#thread/claims.ts";
import { appendEvent, readEvents } from "#thread/events.ts";
import { step } from "#thread/step.ts";
import { LoadedFiles } from "#thread/loaded-files.ts";
import { Summaries } from "#thread/summaries.ts";
import { inProcess } from "#thread/wakeup.ts";
import { runIteration } from "#thread/worker.ts";
import { Database } from "#database/database.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import * as LocalFiles from "#files/local.ts";
import { upload } from "#files/uploads.ts";
import { guessTimeZone } from "#settings.ts";
import { notRun } from "#prompt/texts.ts";
import { ToolRegistry } from "#tools/registry.ts";
import { readOutput } from "#tools/read-output.ts";
import { currentTime } from "#tools/current-time.ts";
import { makeTool, noArguments } from "#tools/tool.ts";
import { toListeners } from "#updates.ts";
import { addInput, takeInputs } from "./queueing.ts";
import { WithoutModel } from "../embedding-model.ts";
import { calls, emulatedModel, setRules, startEmulator } from "./emulator.ts";
import { inNewDataDirectory, main, NewWorkspace, owner } from "./new-database.ts";
import { startRecorder } from "./recorder.ts";

const NewData = Layer.mergeAll(
  inNewDataDirectory(Layer.mergeAll(Database, LocalOutputs.layer, LocalFiles.layer)),
  toListeners,
  inProcess,
  Summaries.layerMemory,
  LoadedFiles.layerMemory,
  WithoutModel,
  NewWorkspace,
);

const say = (text: string) =>
  addInput({ threadId: main, data: { authorId: owner, content: [{ type: "text", text }] } });

const iterate = Effect.gen(function* () {
  const claim = Option.getOrThrow(yield* claimThread());

  yield* runIteration(claim, step);
  yield* releaseClaim(claim);
});

const replies = Effect.map(readEvents(main), (events) =>
  events.flatMap((event): ReadonlyArray<unknown> => {
    switch (event.type) {
      case "model-responded": {
        const { content, stopReason, error } = event.data;
        return [{ content, stopReason, ...(error === undefined ? {} : { error }) }];
      }
      case "tool-started":
        return [`started ${event.data.name}`];
      case "tool-finished": {
        const { content, isError } = event.data;
        const result = content.map((part) =>
          part.type === "text" ? part.text : "hash" in part ? part.hash : "",
        );
        return [{ result: result.join(""), isError }];
      }
      case "turn-finished":
        return [event.data.reason];
      case "instructions":
        return [];
      default:
        return [event.type];
    }
  }),
);

const note = makeTool({
  name: "note",
  description: "Keeps a note.",
  parameters: Schema.Struct({ text: Schema.String }),
  replay: "unsafe",
  run: () => Effect.succeed([{ type: "text", text: "Noted." }] as const),
});

const answer = {
  id: "answer",
  match: { hasToolResult: true },
  reply: [{ type: "text", text: "Done." }],
};

it.live("sends OpenAI's label for what came before a call back with it", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      answer,
      {
        id: "call",
        reply: [
          { type: "text", text: "I'll look." },
          { type: "tool_call", name: "note", arguments: { text: "a" } },
        ],
      },
    ]);
    const { url: recorder, requests } = yield* startRecorder(url, (answer) =>
      answer.replaceAll('"role":"assistant"', '"phase":"commentary","role":"assistant"'),
    );

    yield* say("Hi.").pipe(
      Effect.andThen(Effect.repeat(iterate, { times: 1 })),
      Effect.provide(emulatedModel(recorder)),
      Effect.provideService(ToolRegistry, [note]),
    );
    expect(requests[1]?.body).toMatchObject({
      input: expect.arrayContaining([
        expect.objectContaining({
          role: "assistant",
          phase: "commentary",
          content: [expect.objectContaining({ text: "I'll look." })],
        }),
      ]),
    });
  }).pipe(Effect.provide(NewData)),
);

it.live("records the reply and its reasoning, and sends both back", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      {
        id: "reply",
        reply: [
          { type: "reasoning", text: "They said hello." },
          { type: "text", text: "Hello." },
        ],
      },
    ]);

    yield* say("Hi.").pipe(Effect.andThen(iterate), Effect.provide(emulatedModel(url)));
    expect(yield* replies).toEqual([
      "input",
      {
        content: [
          {
            type: "thinking",
            thinking: "They said hello.",
            providerData: { openai: { itemId: "rs_2" } },
          },
          { type: "text", text: "Hello.", providerData: { openai: { itemId: "msg_3" } } },
        ],
        stopReason: "stop",
      },
      "done",
    ]);

    yield* say("Again.").pipe(Effect.andThen(iterate), Effect.provide(emulatedModel(url)));
    expect((yield* calls(url))[1]).toMatchObject({
      stream: true,
      messages: [
        { role: "developer", parts: [{ type: "text", text: expect.stringContaining("Lumkin") }] },
        {
          role: "user",
          parts: [
            {
              type: "text",
              text: expect.stringMatching(
                /^<message id="1" at="\w{3} [\d-]{10}T[\d:]{5}Z">\nHi\.\n<\/message>$/,
              ),
            },
          ],
        },
        { role: "assistant", parts: [{ type: "text", text: "Hello." }] },
        {
          role: "user",
          parts: [
            {
              type: "text",
              text: expect.stringMatching(
                /^<message id="\d+" at="\w{3} [\d-]{10}T[\d:]{5}Z">\nAgain\.\n<\/message>$/,
              ),
            },
          ],
        },
      ],
    });
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("tells the model when each message was sent, in the owner's time zone", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "reply", reply: [{ type: "text", text: "Hello." }] },
    ]);

    yield* guessTimeZone("Asia/Tokyo");
    yield* addInput({
      threadId: main,
      data: {
        authorId: owner,
        receivedAt: Date.UTC(2026, 11, 23, 16, 5),
        content: [{ type: "text", text: "Hi." }],
      },
    }).pipe(Effect.andThen(iterate), Effect.provide(emulatedModel(url)));

    expect((yield* calls(url))[0].messages.at(-1).parts[0].text).toBe(
      '<message id="1" at="Thu 2026-12-24T01:05+09:00">\nHi.\n</message>',
    );
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("sends the model the files a message has", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "reply", reply: [{ type: "text", text: "A cat." }] },
    ]);
    const picture = yield* upload(Stream.make(new TextEncoder().encode("a picture")), "image/png");
    const notes = yield* upload(Stream.make(new TextEncoder().encode("Book seats.")), "text/plain");

    yield* addInput({
      threadId: main,
      data: {
        authorId: owner,
        content: [
          { type: "text", text: "What's this?" },
          { type: "file", ...picture, name: "cat.png" },
          { type: "file", ...notes, name: "notes.txt" },
        ],
      },
    }).pipe(Effect.andThen(iterate), Effect.provide(emulatedModel(url)));

    expect((yield* calls(url))[0]).toMatchObject({
      messages: [
        { role: "developer" },
        {
          role: "user",
          parts: [
            {
              type: "text",
              text: expect.stringMatching(
                /^<message id="1" at="\w{3} [\d-]{10}T[\d:]{5}Z">\nWhat's this\?$/,
              ),
            },
            { type: "text", text: 'The file "cat.png" (image/png, 9 bytes):' },
            { type: "file", mediaType: "image/png", bytes: 9 },
            {
              type: "text",
              text: 'The file "notes.txt" (text/plain, 11 bytes):\nBook seats.\n</message>',
            },
          ],
        },
      ],
    });
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("retries a failed call twice, and gives up at once if told to wait too long", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "busy", error: { status: 503, message: "Busy.", headers: { "retry-after-ms": "10" } } },
    ]);
    const model = emulatedModel(url);

    yield* say("Hi.").pipe(Effect.andThen(iterate), Effect.provide(model));
    const busy = {
      content: [],
      stopReason: "error",
      error: {
        message: "Internal provider error: Busy.",
        reason: "InternalProviderError",
      },
    };
    expect(yield* replies).toMatchObject(["input", busy, busy, busy, "failed"]);

    yield* setRules(url, [
      {
        id: "limited",
        error: { status: 429, message: "Slow down.", headers: { "retry-after": "120" } },
      },
    ]);
    const before = yield* Clock.currentTimeMillis;
    yield* say("Hi again.").pipe(Effect.andThen(iterate), Effect.provide(model));
    const events = yield* replies;

    expect(events.slice(5)).toMatchObject([
      "input",
      {
        stopReason: "error",
        error: {
          reason: "RateLimitError",
          resetAt: expect.toSatisfy(
            (at: number) => at >= before + 120_000 && at < before + 130_000,
          ),
        },
      },
      "failed",
    ]);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

const withPicture = Effect.fnUntraced(function* (text: string, bytes: string, type = "png") {
  const picture = yield* upload(Stream.make(new TextEncoder().encode(bytes)), `image/${type}`);

  yield* addInput({
    threadId: main,
    data: {
      authorId: owner,
      content: [
        { type: "text", text },
        { type: "file", ...picture, name: `${bytes}.${type}` },
      ],
    },
  });
  return picture.hash;
});

it.live("answers without a file the model turns down, and never sends it again", () =>
  Effect.gen(function* () {
    const fine = { id: "fine", reply: [{ type: "text", text: "I see." }] };
    const { url } = yield* startEmulator([fine]);
    const model = emulatedModel(url);

    yield* withPicture("What's this?", "good").pipe(Effect.andThen(iterate), Effect.provide(model));
    const bad = {
      id: "bad",
      match: { file: "image/webp" },
      error: { status: 400, message: "Invalid image." },
    };

    yield* setRules(url, [bad, fine]);
    const broken = yield* withPicture("And this?", "broken", "webp");
    yield* iterate.pipe(Effect.provide(model));
    yield* say("Thanks.").pipe(Effect.andThen(iterate), Effect.provide(model));

    const events = yield* readEvents(main);
    expect(
      events.flatMap((event): ReadonlyArray<unknown> =>
        event.type === "model-responded"
          ? [event.data.unopened ?? event.data.stopReason]
          : event.type === "turn-finished"
            ? [event.data.reason]
            : [],
      ),
    ).toEqual(["stop", "done", "error", [broken], "done", "stop", "done"]);
    const sent = JSON.stringify((yield* calls(url)).at(-1));

    expect(sent).toContain('\\"broken.webp\\" (image/webp, 6 bytes) couldn\'t be opened');
    expect(sent).toContain('"bytes":4');
    expect(sent).not.toContain('"bytes":6');
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("fails as before when it wasn't the file, and leaves nothing out", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "bad", error: { status: 400, message: "Unknown model." } },
    ]);
    const model = emulatedModel(url);

    yield* withPicture("What's this?", "good").pipe(Effect.andThen(iterate), Effect.provide(model));
    expect(yield* replies).toMatchObject([
      "input",
      { stopReason: "error" },
      { stopReason: "error" },
      "failed",
    ]);
    yield* setRules(url, [{ id: "fine", reply: [{ type: "text", text: "A cat." }] }]);
    yield* say("Again?").pipe(Effect.andThen(iterate), Effect.provide(model));
    expect(JSON.stringify((yield* calls(url)).at(-1))).toContain('"bytes":4');
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("tries again when a reply comes back blank, and fails if they all do", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "blank", reply: [{ type: "text", text: " " }] }]);
    const secondsPass = Effect.forever(Effect.andThen(calls(url), TestClock.adjust("1 second")));

    yield* say("Hi.");
    yield* iterate.pipe(
      Effect.provide(emulatedModel(url)),
      Effect.raceFirst(secondsPass),
      Effect.provide(TestClock.layer()),
    );
    const blank = { content: [], stopReason: "error", error: { reason: "BlankReply" } };

    expect(yield* replies).toMatchObject(["input", blank, blank, blank, "failed"]);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("keeps what it has of a reply that was cut off, and says it was", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "long", reply: [{ type: "text", text: "First of all" }], finish: "length" },
    ]);
    const model = emulatedModel(url);

    yield* say("Tell me everything.").pipe(Effect.andThen(iterate), Effect.provide(model));
    expect(yield* replies).toMatchObject([
      "input",
      {
        content: [{ type: "text", text: "First of all" }],
        stopReason: "length",
        error: { reason: "CutOff" },
      },
      "failed",
    ]);
    yield* say("Go on.").pipe(Effect.andThen(iterate), Effect.provide(model));
    expect(JSON.stringify((yield* calls(url)).at(-1))).toContain("First of all");
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("runs the tool the model calls and sends its result back", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      {
        id: "ask",
        match: { hasToolResult: false },
        reply: [{ type: "tool_call", name: "current_time", arguments: {} }],
      },
      answer,
    ]);

    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-11-26T12:00:00Z")));
    yield* say("What time is it?").pipe(
      Effect.andThen(Effect.repeat(iterate, { times: 1 })),
      Effect.provide(emulatedModel(url)),
    );

    expect(yield* replies).toMatchObject([
      "input",
      {
        content: [{ type: "toolCall", name: "current_time", arguments: {} }],
        stopReason: "toolUse",
      },
      "started current_time",
      {
        result:
          "2026-11-26T12:00:00.000Z, in UTC. The owner's time zone isn't known, so ask them where they're based and save it with settings__update.",
        isError: false,
      },
      { content: [{ type: "text", text: "Done." }], stopReason: "stop" },
      "done",
    ]);
    const [asked, answered] = yield* calls(url);
    expect(asked).toMatchObject({
      tools: ["current_time", "outputs__read", "outputs__grep", "web__fetch"],
    });
    expect(JSON.stringify(answered)).toContain("2026-11-26T12:00:00.000Z");
  }).pipe(Effect.scoped, Effect.provide([NewData, TestClock.layer()])),
);

it.live("answers a call to a missing tool, or with bad arguments, with an error", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      {
        id: "ask",
        match: { hasToolResult: false },
        reply: [
          { type: "tool_call", name: "forget", arguments: {} },
          { type: "tool_call", name: "note", arguments: { text: 5 } },
        ],
      },
      answer,
    ]);

    yield* say("Keep a note.").pipe(
      Effect.andThen(Effect.repeat(iterate, { times: 1 })),
      Effect.provide(emulatedModel(url)),
    );

    expect(yield* replies).toMatchObject([
      "input",
      { stopReason: "toolUse" },
      { result: "There is no tool named forget.", isError: true },
      { result: expect.stringContaining("The arguments don't fit"), isError: true },
      { content: [{ type: "text", text: "Done." }] },
      "done",
    ]);
  }).pipe(Effect.scoped, Effect.provideService(ToolRegistry, [note]), Effect.provide(NewData)),
);

it.live("after a crash, reruns only what is safe to run again", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([answer]);

    yield* say("Note the time.");
    const claim = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(claim);
    yield* appendEvent(claim, {
      type: "model-responded",
      data: {
        api: "openai-responses",
        provider: "openai",
        model: "gpt-x",
        content: [
          { type: "toolCall", id: "call_1", name: "current_time", arguments: {} },
          { type: "toolCall", id: "call_2", name: "note", arguments: { text: "Noon." } },
          { type: "toolCall", id: "call_3", name: "current_time", arguments: {} },
        ],
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
        stopReason: "toolUse",
      },
    });
    const started = (toolCallId: string, name: string) =>
      appendEvent(claim, { type: "tool-started", data: { toolCallId, name, arguments: {} } });
    yield* started("call_1", "current_time");
    yield* started("call_2", "note");
    yield* releaseClaim(claim);

    yield* Effect.repeat(iterate, { times: 1 }).pipe(Effect.provide(emulatedModel(url)));

    expect((yield* replies).slice(2)).toMatchObject([
      "started current_time",
      "started note",
      { result: notRun.started, isError: true },
      { result: notRun.unknown, isError: true },
      "started current_time",
      { isError: false },
      { content: [{ type: "text", text: "Done." }] },
      "done",
    ]);
    const sent = JSON.stringify((yield* calls(url))[0]);
    expect(sent).toContain("This tool was started, but its outcome is unknown.");
    expect(sent).toContain("This tool was not run.");
  }).pipe(
    Effect.scoped,
    Effect.provideService(ToolRegistry, [currentTime, note]),
    Effect.provide(NewData),
  ),
);

it.live("runs calls that can run in parallel at the same time", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      {
        id: "ask",
        match: { hasToolResult: false },
        reply: [
          { type: "tool_call", name: "meet", arguments: {} },
          { type: "tool_call", name: "meet", arguments: {} },
        ],
      },
      answer,
    ]);
    const arrived = yield* Ref.make(0);
    const together = yield* Deferred.make<void>();
    const meet = makeTool({
      name: "meet",
      description: "Waits for another call.",
      parameters: noArguments,
      replay: "safe",
      execution: "parallel",
      run: () =>
        Ref.updateAndGet(arrived, (count) => count + 1).pipe(
          Effect.flatMap((count) =>
            count === 2 ? Deferred.succeed(together, undefined) : Effect.void,
          ),
          Effect.andThen(Deferred.await(together)),
          Effect.timeoutOption(Duration.seconds(1)),
          Effect.map(
            (met) => [{ type: "text", text: Option.isSome(met) ? "Met." : "Alone." }] as const,
          ),
        ),
    });

    yield* say("Meet up.").pipe(
      Effect.andThen(Effect.repeat(iterate, { times: 1 })),
      Effect.provide(emulatedModel(url)),
      Effect.provideService(ToolRegistry, [meet]),
    );

    expect((yield* replies).slice(2, 6)).toEqual([
      "started meet",
      "started meet",
      { result: "Met.", isError: false },
      { result: "Met.", isError: false },
    ]);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("keeps a result too long to send whole, for the model to read in pieces", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      {
        id: "ask",
        match: { hasToolResult: false },
        reply: [{ type: "tool_call", name: "count", arguments: {} }],
      },
      answer,
    ]);
    const count = makeTool({
      name: "count",
      description: "Counts to 3,000.",
      parameters: noArguments,
      replay: "safe",
      run: () => {
        const lines = Array.from({ length: 3_000 }, (_, index) => `line ${index + 1}`);
        return Effect.succeed([{ type: "text", text: lines.join("\n") }] as const);
      },
    });

    yield* say("Count.").pipe(
      Effect.andThen(Effect.repeat(iterate, { times: 1 })),
      Effect.provide(emulatedModel(url)),
      Effect.provideService(ToolRegistry, [count, readOutput]),
    );

    const events = yield* readEvents(main);
    const callId = events.flatMap((event) =>
      event.type === "model-responded"
        ? event.data.content.flatMap((part) => (part.type === "toolCall" ? [part.id] : []))
        : [],
    )[0];
    const [, , , finished] = yield* replies;
    expect(finished).toEqual({
      result: expect.stringContaining(
        `line 1000\n[3000 lines, 29 KB in all. Left out: lines 1001–2000. outputs__read with call_id "${callId}" and offset 1001 reads them, and outputs__grep searches all of it.]\nline 2001\n`,
      ),
      isError: false,
    });
    expect(JSON.stringify((yield* calls(url))[1])).toContain("Left out: lines 1001–2000");

    const read = yield* readOutput.run(
      { call_id: callId ?? "", offset: 1500, limit: 2 },
      { threadId: main, callId: "call_read" },
    );
    expect(read).toEqual([
      {
        type: "text",
        text: "line 1500\nline 1501\n[Lines 1500–1501 shown. More from offset 1502.]",
      },
    ]);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);
