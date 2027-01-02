import { randomUUID } from "node:crypto";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Duration, Effect, FileSystem, Layer, Ref, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpServer } from "effect/http";
import { SqlClient, SqlSchema } from "effect/sql";

import { updateSetting } from "#settings.ts";
import { toListeners } from "#updates.ts";
import { type Audience, threadFor } from "#external/threads.ts";
import { instructionsIn } from "#thread/instructions.ts";
import { offersSection } from "#offers/instructions.ts";
import { render } from "#prompt/sections.ts";
import { readEvents } from "#thread/events.ts";
import { mainThread, startThread as startAlone } from "#thread/threads.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import * as LocalFiles from "#files/local.ts";
import type { Environments } from "#environment/environments.ts";
import { localIn } from "./local-workspaces.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { Workers } from "#workers.ts";
import { calls, ConnectedToEmulator, setRules, startEmulator } from "./emulator.ts";
import {
  AsJson,
  collect,
  Collector,
  everythingIn,
  sendingTo,
  spansIn,
  valueOf,
} from "./collector.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { eventAt, inNewDataDirectory, NewWorkspace, ServerDatabase } from "./new-database.ts";
import { ServerForOne } from "./one-person.ts";
import { soon } from "./waiting.ts";
import { ownersTools, ownersToolsWithout } from "./owners-tools.ts";

const Lumkin = (
  url: string,
  environments: Layer.Layer<Environments, unknown>,
  contextWindow?: number,
) =>
  SignedInAsOwner.pipe(
    Layer.provideMerge(
      Layer.merge(ServerForOne, Workers).pipe(
        Layer.provideMerge(NodeHttpServer.layerTest),
        Layer.provide([
          ConnectedToEmulator(url, contextWindow),
          environments,
          inProcess,
          toListeners,
          toWorkers,
        ]),
        Layer.provideMerge(
          inNewDataDirectory(Layer.mergeAll(ServerDatabase, LocalOutputs.layer, LocalFiles.layer)),
        ),
      ),
    ),
  );

const eventsIn = (threadId: string) =>
  Effect.map(readEvents(threadId), (events) =>
    events.filter(({ type }) => type !== "instructions"),
  );

const log = Effect.flatMap(mainThread(), eventsIn);

const send = (text: string) =>
  HttpClientRequest.post("/threads/main/messages").pipe(
    HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text }] }),
    HttpClient.execute,
  );

type Events = Effect.Success<typeof log>;

const stopIn = (threadId: string) =>
  HttpClient.execute(HttpClientRequest.post(`/threads/${threadId}/stop`));

const stop = stopIn("main");

const eventsOnce = (ready: (events: Events) => boolean) =>
  log.pipe(Effect.filterOrFail(ready), soon);

const finishedTurn = eventsOnce((events) => events.at(-1)?.type === "turn-finished");

const types = (events: Events) => events.map(({ type }) => type);

const running = (pid: number) =>
  Effect.sync(() => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  });

const answer = {
  id: "answer",
  match: { hasToolResult: true },
  reply: [{ type: "text", text: "Done." }],
};

it.live("labels a reply, its model calls and its tools the standard way, without the words", () =>
  Effect.gen(function* () {
    const envelopes = yield* collect;
    const { url } = yield* startEmulator([
      { ...answer, reply: [{ type: "text", text: "Said-by-Lumkin." }] },
      {
        id: "call",
        reply: [
          { type: "tool_call", name: "workspace__read", arguments: { path: "asked-the-tool" } },
        ],
      },
    ]);
    const thread = yield* HttpServer.addressFormattedWith((endpoint) =>
      Effect.gen(function* () {
        yield* send("Said-by-me.");
        yield* finishedTurn;

        return yield* mainThread();
      }).pipe(
        Effect.provide(
          Lumkin(url, NewWorkspace).pipe(
            Layer.provide(AsJson.pipe(Layer.provide(sendingTo(endpoint)))),
          ),
        ),
      ),
    );

    const received = yield* Ref.get(envelopes);
    const labels = (yield* spansIn(received)).flatMap(({ attributes }) => {
      const found = Object.fromEntries(
        attributes.flatMap(({ key }) =>
          key.startsWith("gen_ai.") ? [[key, valueOf(attributes, key)]] : [],
        ),
      );

      return Object.keys(found).length === 0 ? [] : [found];
    });
    const labelled = (operation: string) =>
      labels.filter((found) => found["gen_ai.operation.name"] === operation);

    expect(labels.every((found) => found["gen_ai.conversation.id"] === thread)).toBe(true);
    expect(labelled("execute_tool")).toEqual([
      expect.objectContaining({
        "gen_ai.tool.name": "workspace__read",
        "gen_ai.tool.call.id": expect.any(String),
      }),
    ]);
    expect(labelled("chat")).toHaveLength(2);
    for (const chat of labelled("chat")) {
      expect(chat).toMatchObject({
        "gen_ai.provider.name": "openai",
        "gen_ai.request.model": "gpt-x",
        "gen_ai.usage.input_tokens": expect.stringMatching(/^[1-9]/),
        "gen_ai.usage.output_tokens": expect.stringMatching(/^[1-9]/),
        "gen_ai.usage.cache_read.input_tokens": expect.stringMatching(/^\d/),
      });
    }

    const everything = everythingIn(received);

    for (const words of ["Said-by-me", "Said-by-Lumkin", "asked-the-tool"]) {
      expect(everything).not.toContain(words);
    }
  }).pipe(Effect.scoped, Effect.provide(Collector)),
);

it.live("answers a message sent through the API", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "reply", reply: [{ type: "text", text: "Hello." }] },
    ]);

    yield* Effect.gen(function* () {
      yield* send("Hi.");
      const events = yield* finishedTurn;

      expect(types(events)).toEqual(["input", "model-responded", "turn-finished"]);
      expect(events[1]?.data).toMatchObject({ content: [{ type: "text", text: "Hello." }] });
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));

    expect((yield* calls(url))[0]).toMatchObject({
      tools: ownersTools,
    });
  }).pipe(Effect.scoped),
);

it.live(
  "gives a group nothing private but a folder of its own, and the owner's own chat everything but threads and letters",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const { url } = yield* startEmulator([
        { id: "reply", reply: [{ type: "text", text: "Hello." }] },
      ]);

      const askIn = Effect.fnUntraced(function* (chat: string, audience: Audience) {
        const { threadId } = yield* threadFor("telegram", chat, audience);

        yield* HttpClientRequest.post(`/threads/${threadId}/messages`).pipe(
          HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text: "Hi." }] }),
          HttpClient.execute,
        );
        yield* eventsIn(threadId).pipe(
          Effect.filterOrFail((events) => events.at(-1)?.type === "turn-finished"),
          soon,
        );
      });

      yield* Effect.gen(function* () {
        yield* askIn("-100", "shared");
        yield* askIn("42", "private");
      }).pipe(Effect.provide(Lumkin(url, localIn(directory))));

      const [group, own] = yield* calls(url);

      expect(group.tools).toEqual([
        "current_time",
        "outputs__read",
        "outputs__grep",
        "web__fetch",
        "web__search",
        "browser__open",
        "browser__act",
        "browser__hand_over",
        "calendar__create_event",
        "calendar__list_events",
        "calendar__update_event",
        "calendar__delete_event",
        "thread__react",
        "thread__send_poll",
        "settings__read",
        "settings__update",
        "thread__read_polls",
        "thread__fetch_files",
        "thread__transcribe",
        "notes__save",
        "notes__search",
        "thread__send_files",
        "schedule__create_reminder",
        "schedule__create_event_reminder",
        "schedule__create_automation",
        "schedule__create_script",
        "schedule__list",
        "schedule__update_reminder",
        "schedule__update_event_reminder",
        "schedule__update_automation",
        "schedule__update_script",
        "schedule__delete",
        "images__generate",
        "workspace__read",
        "workspace__watch",
        "workspace__write",
        "workspace__edit",
        "workspace__shell",
        "credentials__list",
        "credentials__request",
        "skill__read",
      ]);
      expect(JSON.stringify(group.messages[0])).toContain(
        JSON.stringify(
          render([
            ...instructionsIn("shared", false),
            ...offersSection([
              { offer: "ambient_mode", used: false, offeredFor: [] },
              { offer: "schedule", used: false, offeredFor: [] },
            ]),
          ]),
        ),
      );
      const onlyHere = ["thread__react", "thread__send_poll", "thread__read_polls"];

      expect(own.tools).toEqual(expect.arrayContaining(onlyHere));
      expect(own.tools.filter((name: string) => !onlyHere.includes(name))).toEqual(
        ownersToolsWithout("thread__reply"),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const startRun = Effect.fnUntraced(function* (home: string, readOnly = false, trigger = "{}") {
  const sql = yield* SqlClient.SqlClient;
  const run = yield* startAlone();
  const automation = randomUUID();

  yield* sql`
    insert into automations ${sql.insert({
      id: automation,
      thread_id: home,
      name: "Bins reminder",
      instructions: "Remind us about the bins.",
      read_only: readOnly ? 1 : 0,
      trigger,
      enabled_at: 0,
      created_at: 0,
      changed_at: 0,
    })}
  `;
  yield* sql`insert into automation_runs ${sql.insert({
    id: randomUUID(),
    automation_id: automation,
    thread_id: run,
    due_at: 0,
    created_at: 0,
  })}`;

  return { automation, run };
});

it.live("gives each group its own folder, which what's scheduled there shares", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
    const { url } = yield* startEmulator([]);

    const runIn = Effect.fnUntraced(function* (threadId: string, command: string) {
      yield* setRules(url, [
        {
          id: "ask",
          match: { hasToolResult: false },
          reply: [{ type: "tool_call", name: "workspace__shell", arguments: { command } }],
        },
        answer,
      ]);
      yield* HttpClientRequest.post(`/threads/${threadId}/messages`).pipe(
        HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text: "Go on." }] }),
        HttpClient.execute,
      );
      const events = yield* eventsIn(threadId).pipe(
        Effect.filterOrFail((events) => events.at(-1)?.type === "turn-finished"),
        soon,
      );

      return JSON.stringify(events.find(({ type }) => type === "tool-finished")?.data);
    });

    yield* Effect.gen(function* () {
      const climbing = yield* threadFor("telegram", "-100", "shared");
      const family = yield* threadFor("telegram", "-200", "shared");
      const { run } = yield* startRun(climbing.threadId);

      yield* runIn(yield* mainThread(), "echo own-notes > kept.txt");
      yield* runIn(climbing.threadId, "echo climbing-notes > kept.txt");
      yield* runIn(family.threadId, "echo family-notes > kept.txt");

      const groups = yield* Effect.map(fs.readDirectory(`${directory}/groups`), (ids) =>
        ids.map((id) => `${directory}/groups/${id}`),
      );
      const kept = yield* Effect.forEach([`${directory}/workspace`, ...groups], (folder) =>
        fs.readFileString(`${folder}/kept.txt`),
      );
      const said = yield* runIn(run, "cat kept.txt");

      expect(kept.toSorted()).toEqual(["climbing-notes\n", "family-notes\n", "own-notes\n"]);
      expect(said).toContain("climbing-notes");
    }).pipe(Effect.provide(Lumkin(url, localIn(directory))));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("sends an automation's message where it was set up, with only what that place allows", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const { url } = yield* startEmulator([
      {
        id: "send",
        match: { hasToolResult: false },
        reply: [
          {
            type: "tool_call",
            name: "thread__send_message",
            arguments: { text: "Bins go **out** today." },
          },
        ],
      },
      answer,
    ]);

    const runFor = Effect.fnUntraced(function* (home: string) {
      const { automation, run } = yield* startRun(home);

      yield* HttpClientRequest.post(`/threads/${run}/messages`).pipe(
        HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text: "It's time." }] }),
        HttpClient.execute,
      );
      const sent = yield* eventsIn(home).pipe(
        Effect.filterOrFail((events) => events.at(-1)?.type === "turn-finished"),
        soon,
      );
      yield* eventsIn(run).pipe(
        Effect.filterOrFail((events) => events.at(-1)?.type === "turn-finished"),
        soon,
      );

      expect(types(sent)).toEqual(["sent", "turn-finished"]);
      expect(sent[0]?.data).toEqual({
        automationId: automation,
        name: "Bins reminder",
        runThreadId: run,
        content: [{ type: "text", text: "Bins go **out** today." }],
      });
    });

    yield* Effect.gen(function* () {
      const group = yield* threadFor("telegram", "-100", "shared");

      yield* runFor(yield* mainThread());
      yield* runFor(group.threadId);
      expect(yield* calls(url)).toHaveLength(4);

      yield* send("Which bins?");
      yield* eventsOnce((events) => events.length > 2 && events.at(-1)?.type === "turn-finished");
    }).pipe(Effect.provide(Lumkin(url, localIn(directory))));

    const [own, , group, , next] = yield* calls(url);

    expect(own.tools).toContain("thread__send_message");
    expect(own.tools).toContain("codemode");
    expect(group.tools).toEqual([
      "current_time",
      "outputs__read",
      "outputs__grep",
      "web__fetch",
      "web__search",
      "browser__open",
      "browser__act",
      "browser__hand_over",
      "calendar__create_event",
      "calendar__list_events",
      "calendar__update_event",
      "calendar__delete_event",
      "thread__read_polls",
      "thread__fetch_files",
      "thread__transcribe",
      "notes__search",
      "thread__send_message",
      "images__generate",
      "workspace__read",
      "workspace__watch",
      "workspace__write",
      "workspace__edit",
      "workspace__shell",
      "credentials__list",
      "credentials__request",
    ]);
    expect(next.tools).not.toContain("thread__send_message");
    expect(JSON.stringify(next.messages)).toMatch(
      /<sent automation=\\"[\da-f-]{36}\\" name=\\"Bins reminder\\">\\nBins go \*\*out\*\* today\.\\n<\/sent>/,
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("gives a read-only automation only what reads, and the message it sends", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const { url } = yield* startEmulator([
      {
        id: "change",
        match: { hasToolResult: false },
        reply: [
          { type: "tool_call", name: "workspace__shell", arguments: { command: "touch made.txt" } },
        ],
      },
      answer,
    ]);

    yield* Effect.gen(function* () {
      const group = yield* threadFor("telegram", "-100", "shared");

      for (const home of [yield* mainThread(), group.threadId]) {
        const { run } = yield* startRun(home, true);

        yield* HttpClientRequest.post(`/threads/${run}/messages`).pipe(
          HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text: "It's time." }] }),
          HttpClient.execute,
        );
        const events = yield* eventsIn(run).pipe(
          Effect.filterOrFail((events) => events.at(-1)?.type === "turn-finished"),
          soon,
        );

        expect(events.find(({ type }) => type === "tool-finished")?.data).toMatchObject({
          isError: true,
        });
      }
    }).pipe(Effect.provide(Lumkin(url, localIn(directory))));

    const [own, , group] = yield* calls(url);

    expect(own.tools).toEqual([
      "current_time",
      "outputs__read",
      "outputs__grep",
      "web__fetch",
      "web__search",
      "browser__open",
      "codemode",
      "documents__search",
      "documents__read",
      "settings__check_server",
      "machines__list",
      "settings__read",
      "history__query",
      "calendar__list_events",
      "notes__search",
      "thread__send_message",
      "workspace__read",
      "workspace__watch",
    ]);
    expect(group.tools).toEqual([
      "current_time",
      "outputs__read",
      "outputs__grep",
      "web__fetch",
      "web__search",
      "browser__open",
      "calendar__list_events",
      "thread__read_polls",
      "notes__search",
      "thread__send_message",
      "workspace__read",
      "workspace__watch",
    ]);
    expect(JSON.stringify(own)).toContain("You can only look things up here");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("lets a look send a message now, or hold it until a better time", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const { url } = yield* startEmulator([
      {
        id: "tell",
        match: { hasToolResult: false },
        reply: [
          {
            type: "tool_call",
            name: "thread__hold_message",
            arguments: { text: "The lease.", until: "2099-01-01T09:00" },
          },
          {
            type: "tool_call",
            name: "thread__send_message",
            arguments: { text: "Two deliveries are coming.", why_now: "It will have come." },
          },
        ],
      },
      answer,
    ]);

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const home = yield* mainThread();
      yield* sql`insert into settings (key, value, changed_at) values ('locale.time_zone', '"Asia/Singapore"', 1)`;
      const { run } = yield* startRun(home, true, '{"kind":"looks"}');

      yield* HttpClientRequest.post(`/threads/${run}/messages`).pipe(
        HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text: "It's time." }] }),
        HttpClient.execute,
      );
      const events = yield* eventsIn(run).pipe(
        Effect.filterOrFail((events) => events.at(-1)?.type === "turn-finished"),
        soon,
      );
      const sent = yield* eventsIn(home).pipe(
        Effect.filterOrFail((events) => events.some(({ type }) => type === "sent")),
        soon,
      );

      expect(events.filter(({ type }) => type === "tool-finished")).toMatchObject([
        { data: { isError: false } },
        { data: { isError: false } },
      ]);
      expect(sent.find(({ type }) => type === "sent")?.data).toMatchObject({
        content: [{ type: "text", text: "Two deliveries are coming." }],
      });
    }).pipe(Effect.provide(Lumkin(url, localIn(directory))));

    const [{ tools }] = yield* calls(url);

    expect(tools).toEqual([
      "current_time",
      "outputs__read",
      "outputs__grep",
      "web__search",
      "codemode",
      "documents__search",
      "documents__read",
      "settings__check_server",
      "machines__list",
      "settings__read",
      "history__query",
      "calendar__list_events",
      "notes__search",
      "workspace__read",
      "workspace__watch",
      "thread__send_message",
      "thread__hold_message",
      "schedule__list",
      "schedule__look_again",
      "schedule__cancel_look",
    ]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("copies a message's files into the workspace, where the model reads on in them", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const { url } = yield* startEmulator([]);
    const rows = Array.from({ length: 1500 }, (_, row) => `${row}`).join("\n");

    yield* Effect.gen(function* () {
      const { hash } = yield* HttpClientRequest.post("/files").pipe(
        HttpClientRequest.bodyText(rows, "text/csv"),
        HttpClient.execute,
        Effect.flatMap((response) => response.json),
        Effect.flatMap(Schema.decodeUnknownEffect(Schema.Struct({ hash: Schema.String }))),
      );
      const path = `attachments/${hash.slice(0, 8)}/rows.csv`;

      yield* setRules(url, [
        {
          id: "read on",
          match: { hasToolResult: false },
          reply: [
            { type: "tool_call", name: "workspace__read", arguments: { path, offset: 1001 } },
          ],
        },
        answer,
      ]);
      yield* HttpClientRequest.post("/threads/main/messages").pipe(
        HttpClientRequest.bodyJsonUnsafe({
          content: [{ type: "file", hash, name: "rows.csv" }],
        }),
        HttpClient.execute,
      );
      const events = yield* finishedTurn;

      expect(yield* fs.readFileString(`${directory}/workspace/${path}`)).toBe(rows);
      expect((yield* calls(url))[0].messages.at(-1).parts.at(-1).text).toMatch(
        new RegExp(
          `^<message id="1" at="[^"]+">\nThe file "rows.csv" \\(text/csv, ${rows.length} bytes\\), at ${path}:\n0\n1\n[^]*\n999\n\\[Lines 1–1000 shown. More from offset 1001.\\]\n</message>$`,
        ),
      );
      expect(events.find(({ type }) => type === "tool-finished")?.data).toMatchObject({
        content: [{ type: "text", text: expect.stringMatching(/^1000\n1001\n[^]*\n1499$/) }],
        isError: false,
      });
    }).pipe(Effect.provide(Lumkin(url, localIn(directory))));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("shows the model a picture it reads, keeping only a reference to it in the log", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const picture = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    yield* fs.makeDirectory(`${directory}/workspace`);
    yield* fs.writeFile(`${directory}/workspace/photo.txt`, picture);
    const { url } = yield* startEmulator([
      {
        id: "look",
        match: { hasToolResult: false },
        reply: [{ type: "tool_call", name: "workspace__read", arguments: { path: "photo.txt" } }],
      },
      answer,
    ]);

    yield* Effect.gen(function* () {
      yield* send("What's in the photo?");
      const events = yield* finishedTurn;

      expect(events.find(({ type }) => type === "tool-finished")?.data).toEqual({
        toolCallId: expect.any(String),
        content: [
          { type: "text", text: "photo.txt is a picture:" },
          {
            type: "file",
            hash: expect.any(String),
            mediaType: "image/png",
            size: picture.length,
            name: "photo.txt",
          },
        ],
        isError: false,
        file: { path: "photo.txt" },
      });
      expect((yield* calls(url))[1].messages.at(-1).parts).toEqual([
        expect.objectContaining({ type: "file", mediaType: "image/png" }),
        {
          type: "tool_result",
          id: expect.any(String),
          name: "workspace__read",
          output: "photo.txt is a picture:",
        },
      ]);
    }).pipe(Effect.provide(Lumkin(url, localIn(directory))));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("runs commands in the environment, when there is one", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const { url } = yield* startEmulator([
      {
        id: "ask",
        match: { hasToolResult: false },
        reply: [
          {
            type: "tool_call",
            name: "workspace__shell",
            arguments: { command: "echo hi > note.txt; cat note.txt" },
          },
        ],
      },
      answer,
    ]);

    yield* Effect.gen(function* () {
      yield* send("Write a note.");
      const events = yield* finishedTurn;

      expect(events.find(({ type }) => type === "tool-finished")?.data).toEqual({
        toolCallId: expect.any(String),
        content: [{ type: "text", text: "hi\n[Exit code 0.]" }],
        isError: false,
      });
    }).pipe(Effect.provide(Lumkin(url, localIn(directory))));

    expect(yield* fs.readFileString(`${directory}/workspace/note.txt`)).toBe("hi\n");
    expect((yield* calls(url))[0]).toMatchObject({
      tools: ownersTools,
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("stops a turn while the model is answering, with everything they had written", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "slow", reply: [{ type: "text", text: "Too late." }], timing: { ttftMs: 30_000 } },
    ]);

    yield* Effect.gen(function* () {
      yield* send("Hi.");
      yield* soon(Effect.filterOrFail(calls(url), (asked) => asked.length > 0));
      yield* send("Never mind, something else.");
      yield* soon(Effect.filterOrFail(calls(url), (asked) => asked.length > 1));

      expect((yield* stop).status).toBe(204);
      expect(types(yield* finishedTurn)).toEqual(["input", "input", "turn-finished"]);

      yield* setRules(url, [{ id: "quick", reply: [{ type: "text", text: "Sure." }] }]);
      yield* send("Now this.");

      const events = yield* eventsOnce((events) => events.length === 6);

      expect(types(events)).toEqual([
        "input",
        "input",
        "turn-finished",
        "input",
        "model-responded",
        "turn-finished",
      ]);
      expect(events[2]?.data).toEqual({ reason: "stopped" });
      expect(events[5]?.data).toEqual({ reason: "done" });
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));
  }).pipe(Effect.scoped),
);

it.live("stops a turn while a command runs, and the command with it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const { url } = yield* startEmulator([
      {
        id: "ask",
        match: { hasToolResult: false },
        reply: [
          {
            type: "tool_call",
            name: "workspace__shell",
            arguments: { command: "sleep 30 & echo $! > child; wait" },
          },
        ],
      },
      answer,
    ]);

    yield* Effect.gen(function* () {
      yield* send("Take your time.");
      const child = yield* fs.readFileString(`${directory}/workspace/child`).pipe(
        Effect.filterOrFail((pid) => pid.endsWith("\n")),
        Effect.map(Number),
        soon,
      );

      expect((yield* stop).status).toBe(204);

      const events = yield* finishedTurn;

      expect(types(events)).toEqual([
        "input",
        "model-responded",
        "tool-started",
        "tool-finished",
        "turn-finished",
      ]);
      expect(events[3]?.data).toEqual({
        toolCallId: expect.any(String),
        content: [{ type: "text", text: "Stopped before it finished." }],
        isError: true,
        stopped: true,
      });
      expect(events[4]?.data).toEqual({ reason: "stopped" });
      yield* Effect.filterOrFail(running(child), (alive) => !alive).pipe(soon);
    }).pipe(Effect.provide(Lumkin(url, localIn(directory))));

    expect(yield* calls(url)).toHaveLength(1);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const Setup = Schema.Struct({
  id: Schema.String,
  version: Schema.String,
  instructions: Schema.String,
  tools: Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({ name: Schema.String, description: Schema.String, inputSchema: Schema.Json }),
    ),
  ),
  effort: Schema.String,
  time_zone: Schema.String,
});

const setups = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Setup,
    execute: () =>
      sql`select id, version, instructions, tools, effort, time_zone from setups order by rowid`,
  })(undefined);
});

const setupsUsed = (events: Events) =>
  events.flatMap((event) => (event.type === "model-responded" ? [event.data.setupId] : []));

it.live("keeps what each reply was made with, once for as long as it stays the same", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "reply", reply: [{ type: "text", text: "Hello." }] },
    ]);
    const turns = (count: number) =>
      eventsOnce(
        (events) => events.filter(({ type }) => type === "turn-finished").length === count,
      );

    yield* Effect.gen(function* () {
      yield* send("One.");
      yield* turns(1);
      yield* send("Two.");
      yield* turns(2);

      const [first, ...others] = yield* setups;

      expect(others).toEqual([]);
      expect(setupsUsed(yield* log)).toEqual([first?.id, first?.id]);

      yield* updateSetting("locale.time_zone", "Asia/Singapore").pipe(Effect.provide(toListeners));
      yield* send("Three.");
      yield* turns(3);

      const [, second] = yield* setups;

      expect(setupsUsed(yield* log)).toEqual([first?.id, first?.id, second?.id]);
      expect(second).toEqual({ ...first, id: second?.id, time_zone: "Asia/Singapore" });
      expect(first?.version).toBe("dev");
      expect(first?.instructions).toContain(render(instructionsIn("main", false)));

      const [asked] = yield* calls(url);

      expect(first?.tools.map(({ name }) => name)).toEqual(asked.tools);
      expect(first?.tools[0]).toMatchObject({
        name: "current_time",
        description: expect.stringMatching(/./),
        inputSchema: { type: "object" },
      });

      const shown = yield* Effect.flatMap(
        HttpClient.get("/threads/main/events"),
        ({ text }) => text,
      );

      expect(shown).toContain("Three.");
      expect(shown).not.toContain("setupId");
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));
  }).pipe(Effect.scoped),
);

it.live("does nothing when the thread isn't working", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([]);

    yield* Effect.gen(function* () {
      expect((yield* stop).status).toBe(204);
      expect(yield* eventsOnce(() => true)).toEqual([]);
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));
  }).pipe(Effect.scoped),
);

it.live(
  "summarises while the owner waits when a message takes the thread past 95%, and goes on from the summary",
  () =>
    Effect.gen(function* () {
      const first = `Trip plans: ${"Kyoto in spring. ".repeat(10)}`;
      const second = `Hotel: ${"Gion, two nights. ".repeat(4500)}`;
      const { url } = yield* startEmulator([
        {
          id: "summary",
          match: { textContains: "Summarise the thread above" },
          reply: [{ type: "text", text: "The owner is planning Kyoto in spring." }],
        },
        { id: "answer", reply: [{ type: "text", text: "Noted." }] },
      ]);

      yield* Effect.gen(function* () {
        yield* send(first);
        yield* finishedTurn;
        yield* send(second);
        const events = yield* eventsOnce((events) => events.length === 7);

        expect(types(events)).toEqual([
          "input",
          "model-responded",
          "turn-finished",
          "input",
          "compacted",
          "model-responded",
          "turn-finished",
        ]);
        expect(events[4]?.data).toMatchObject({
          upTo: 4,
          summary: "The owner is planning Kyoto in spring.",
          setupId: (yield* setups)[0]?.id,
        });
      }).pipe(Effect.provide(Lumkin(url, NewWorkspace, 29_000)));

      const asked = (yield* calls(url)).map((call) => JSON.stringify(call));

      expect(asked.length).toBeGreaterThanOrEqual(3);
      expect(asked[1]).toContain("Trip plans");
      expect(asked[2]).toContain("The owner is planning Kyoto in spring.");
      expect(asked[2]).toContain("Hotel: Gion");
      expect(asked[2]).not.toContain("Trip plans");
    }).pipe(Effect.scoped),
);

it.live("summarises once when the provider finds the prompt too long, and tries again", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      {
        id: "too-long",
        match: { textContains: "Second" },
        times: 1,
        error: {
          status: 400,
          type: "invalid_request_error",
          code: "context_length_exceeded",
          message: "Your input exceeds the context window of this model.",
        },
      },
      {
        id: "summary",
        match: { textContains: "Summarise the thread above" },
        reply: [{ type: "text", text: "The owner said hello." }],
      },
      { id: "answer", reply: [{ type: "text", text: "Noted." }] },
    ]);

    yield* Effect.gen(function* () {
      yield* send("First.");
      yield* finishedTurn;
      yield* send("Second.");
      const events = yield* eventsOnce((events) => events.length === 8);

      expect(types(events)).toEqual([
        "input",
        "model-responded",
        "turn-finished",
        "input",
        "model-responded",
        "compacted",
        "model-responded",
        "turn-finished",
      ]);
      expect(events[4]?.data).toMatchObject({ stopReason: "error" });
      expect(events[5]?.data).toMatchObject({ upTo: 4 });
      expect(events[6]?.data).toMatchObject({ content: [{ type: "text", text: "Noted." }] });
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));
  }).pipe(Effect.scoped),
);

const flagged = {
  status: 400,
  type: "invalid_request_error",
  code: "invalid_prompt",
  message: "Invalid prompt: your prompt was flagged as potentially violating our usage policy.",
};

const usesTheShell = [
  {
    id: "call",
    match: { textContains: "Look it up.", hasToolResult: false },
    times: 1,
    reply: [
      {
        type: "tool_call",
        name: "workspace__shell",
        arguments: { command: "echo found-$((40 + 2))" },
      },
    ],
  },
  {
    id: "summary",
    match: { textContains: "Summarise the thread above" },
    reply: [{ type: "text", text: "The owner had something looked up." }],
  },
];

const noted = { id: "answer", reply: [{ type: "text", text: "Noted." }] };

const turnsEnded = (count: number) =>
  eventsOnce(
    (events) =>
      events.at(-1)?.type === "turn-finished" &&
      events.filter(({ type }) => type === "turn-finished").length === count,
  );

const asked = (url: string) =>
  Effect.map(calls(url), (all) => all.map((call) => JSON.stringify(call.messages)));

it.live("answers from the latest messages when the provider refuses the whole thread", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "refused", match: { textContains: "Order them." }, times: 1, error: flagged },
      ...usesTheShell,
      noted,
    ]);

    yield* Effect.gen(function* () {
      yield* send("Look it up.");
      yield* turnsEnded(1);
      yield* send("Order them.");
      const events = yield* turnsEnded(2);

      expect(types(events).slice(6)).toEqual([
        "input",
        "model-responded",
        "compacted",
        "model-responded",
        "turn-finished",
      ]);
      expect(events[7]?.data).toMatchObject({
        stopReason: "error",
        error: { reason: "ContentPolicyError" },
      });
      expect(events[8]?.data).toEqual({
        upTo: events[5]?.seq,
        recent: [
          { at: expect.any(Number), from: expect.any(String), text: "Look it up." },
          { at: expect.any(Number), from: "Lumkin", text: "Noted." },
        ],
      });
      expect(events[9]?.data).toMatchObject({ content: [{ type: "text", text: "Noted." }] });
      expect(events[10]?.data).toEqual({ reason: "done" });

      yield* soon(Effect.filterOrFail(calls(url), (all) => all.length === 5));
      yield* Effect.sleep(Duration.millis(300));
      yield* send("Thanks.");
      const after = yield* turnsEnded(3);

      expect(types(after).slice(11)).toEqual([
        "input",
        "compacted",
        "model-responded",
        "turn-finished",
      ]);
      expect(after[12]?.data).toMatchObject({
        upTo: events[5]?.seq,
        summary: "The owner had something looked up.",
      });
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));

    const [, , whole, short, summary, next] = yield* asked(url);

    expect(whole).toContain("found-42");
    expect(short).not.toContain("found-");
    expect(short).toContain("Look it up.");
    expect(short).toContain("Order them.");
    expect(summary).toContain("found-42");
    expect(summary).not.toContain("Order them.");
    expect(next).toContain("The owner had something looked up.");
    expect(next).toContain("Order them.");
    expect(next).not.toContain("found-");
  }).pipe(Effect.scoped),
);

it.live("leaves a message out of what comes after once it has been refused on its own", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "refused", match: { textContains: "Forbidden words." }, error: flagged },
      ...usesTheShell,
      noted,
    ]);

    yield* Effect.gen(function* () {
      yield* send("Look it up.");
      yield* turnsEnded(1);
      yield* send("Forbidden words.");
      const events = yield* turnsEnded(2);

      expect(types(events).slice(6)).toEqual([
        "input",
        "model-responded",
        "model-responded",
        "model-responded",
        "turn-finished",
      ]);
      expect(events[9]?.data).toMatchObject({ error: { reason: "ContentPolicyError" } });
      expect(events[10]?.data).toEqual({ reason: "failed" });

      yield* send("Something else.");
      const after = yield* turnsEnded(3);

      expect(after.at(-1)?.data).toEqual({ reason: "done" });
      expect(JSON.stringify(after)).toContain("Forbidden words.");
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));

    const next = (yield* asked(url)).at(-1);

    expect(next).toContain("Something else.");
    expect(next).toContain("found-42");
    expect(next).toContain("<refused>");
    expect(next).not.toContain("Forbidden words.");
  }).pipe(Effect.scoped),
);

it.live("starts again from the new message when an earlier one is what's refused", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      {
        id: "answered once",
        match: { textContains: "An old story." },
        times: 1,
        reply: [{ type: "text", text: "Nice." }],
      },
      { id: "whole", match: { textContains: "What's on today?" }, times: 1, error: flagged },
      { id: "in words", match: { textContains: "An old story." }, error: flagged },
      noted,
    ]);

    yield* Effect.gen(function* () {
      yield* send("An old story.");
      const first = yield* turnsEnded(1);

      yield* send("What's on today?");
      const events = yield* turnsEnded(2);

      expect(types(events).slice(3)).toEqual([
        "input",
        "model-responded",
        "model-responded",
        "compacted",
        "model-responded",
        "turn-finished",
      ]);
      expect(events[6]?.data).toEqual({ upTo: first.at(-1)?.seq, recent: [] });
      expect(events.at(-1)?.data).toEqual({ reason: "done" });

      yield* send("And tomorrow?");
      const after = yield* turnsEnded(3);

      expect(types(after).slice(9)).toEqual(["input", "model-responded", "turn-finished"]);
      expect(JSON.stringify(after)).toContain("An old story.");
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));

    const all = yield* asked(url);

    expect(all).toHaveLength(5);
    expect(all[2]).toContain("An old story.");
    expect(all[3]).toContain("<left-out>");
    expect(all[4]).toContain("What's on today?");
    expect(all.slice(3).join()).not.toContain("An old story.");
  }).pipe(Effect.scoped),
);

it.live("starts again from the new message when what's refused is in what was kept", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "whole", match: { textContains: "Second." }, times: 1, error: flagged },
      {
        id: "summary",
        match: { textContains: "Summarise the thread above" },
        error: { status: 400, message: "Not now." },
      },
      { id: "again", match: { textContains: "Third." }, times: 2, error: flagged },
      noted,
    ]);

    yield* Effect.gen(function* () {
      yield* send("First.");
      yield* turnsEnded(1);
      yield* send("Second.");
      yield* turnsEnded(2);
      yield* send("Third.");
      const events = yield* turnsEnded(3);

      expect(events.at(-1)?.data).toEqual({ reason: "done" });
      expect(
        events.flatMap((event) => (event.type === "compacted" ? [event.data.recent?.length] : [])),
      ).toEqual([2, 0]);
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));

    const last = (yield* asked(url)).at(-1);

    expect(last).toContain("Third.");
    expect(last).not.toContain("First.");
    expect(last).not.toContain("Second.");
  }).pipe(Effect.scoped),
);

it.live("says which tools were used before a refusal, without what they returned", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "refused", match: { hasToolResult: true }, error: flagged },
      ...usesTheShell,
      noted,
    ]);

    yield* Effect.gen(function* () {
      yield* send("Hello.");
      yield* turnsEnded(1);
      yield* send("Look it up.");
      const events = yield* turnsEnded(2);

      expect(events.at(-1)?.data).toEqual({ reason: "failed" });
      yield* send("Did you?");
      yield* turnsEnded(3);
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));

    const all = yield* asked(url);

    expect(all).toHaveLength(6);
    expect(all[4]).toContain("found-42");
    expect(all[4]).not.toContain("Hello.");
    expect(all[5]).toContain("workspace__shell");
    expect(all[5]).not.toContain("found-");
    expect(all[5]).not.toContain("Look it up.");
  }).pipe(Effect.scoped),
);

it.live("tries only once when a refused message is the first in its thread", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "refused", match: { textContains: "Forbidden words." }, error: flagged },
      noted,
    ]);

    yield* Effect.gen(function* () {
      yield* send("Forbidden words.");
      const events = yield* turnsEnded(1);

      expect(types(events)).toEqual(["input", "model-responded", "turn-finished"]);
      yield* send("Something else.");
      expect((yield* turnsEnded(2)).at(-1)?.data).toEqual({ reason: "done" });
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));

    const all = yield* asked(url);

    expect(all).toHaveLength(2);
    expect(all[1]).not.toContain("Forbidden words.");
  }).pipe(Effect.scoped),
);

it.live("goes on with the latest messages when the summary is refused too", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "refused", match: { textContains: "Order them." }, times: 1, error: flagged },
      { id: "no summary", match: { textContains: "Summarise the thread above" }, error: flagged },
      noted,
    ]);

    yield* Effect.gen(function* () {
      yield* send("Hello.");
      yield* turnsEnded(1);
      yield* send("Order them.");
      yield* turnsEnded(2);
      yield* soon(Effect.filterOrFail(calls(url), (all) => all.length === 4));
      yield* send("Thanks.");
      const events = yield* turnsEnded(3);

      expect(events.at(-1)?.data).toEqual({ reason: "done" });
      expect(types(events).filter((type) => type === "compacted")).toHaveLength(1);
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));

    const last = (yield* asked(url)).at(-1);

    expect(last).toContain("Hello.");
    expect(last).toContain("Order them.");
    expect(last).toContain("Thanks.");
  }).pipe(Effect.scoped),
);

it.live("gives up on the latest messages too when the provider stays busy", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "refused", match: { textContains: "Order them." }, times: 1, error: flagged },
      {
        id: "busy",
        match: { textContains: "Order them." },
        error: { status: 503, message: "Busy.", headers: { "retry-after-ms": "1" } },
      },
      noted,
    ]);

    yield* Effect.gen(function* () {
      yield* send("Hello.");
      yield* turnsEnded(1);
      yield* send("Order them.");
      const events = yield* turnsEnded(2);

      expect(events.at(-1)?.data).toEqual({ reason: "failed" });
      expect(types(events)).not.toContain("compacted");
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));

    expect((yield* calls(url)).length).toBeLessThanOrEqual(5);
  }).pipe(Effect.scoped),
);

it.live(
  "summarises in the background after a reply past 80%, and takes it in before the next call",
  () =>
    Effect.gen(function* () {
      const { url } = yield* startEmulator([
        {
          id: "summary",
          match: { textContains: "Summarise the thread above" },
          reply: [{ type: "text", text: "The owner is planning Kyoto in spring." }],
        },
        { id: "answer", reply: [{ type: "text", text: "Noted." }] },
      ]);

      yield* Effect.gen(function* () {
        yield* send(`Trip plans: ${"Kyoto in spring. ".repeat(4000)}`);
        yield* finishedTurn;
        yield* soon(Effect.filterOrFail(calls(url), (asked) => asked.length === 2));
        yield* Effect.sleep(Duration.millis(300));
        yield* send("Thanks.");
        const events = yield* eventsOnce((events) => events.length === 7);

        expect(types(events)).toEqual([
          "input",
          "model-responded",
          "turn-finished",
          "input",
          "compacted",
          "model-responded",
          "turn-finished",
        ]);
        expect(events[4]?.data).toMatchObject({
          upTo: 2,
          summary: "The owner is planning Kyoto in spring.",
        });
      }).pipe(Effect.provide(Lumkin(url, NewWorkspace, 29_000)));

      const asked = (yield* calls(url)).map((call) => JSON.stringify(call));

      expect(asked).toHaveLength(3);
      expect(asked[2]).toContain("The owner is planning Kyoto in spring.");
      expect(asked[2]).not.toContain("Trip plans");
    }).pipe(Effect.scoped),
);

const startThread = (parentEventId: string) =>
  HttpClientRequest.post("/threads").pipe(
    HttpClientRequest.bodyJsonUnsafe({ parentEventId }),
    HttpClient.execute,
    Effect.flatMap((response) => response.json),
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.Struct({ id: Schema.String }))),
    Effect.map(({ id }) => id),
  );

const sendTo = (threadId: string, text: string) =>
  HttpClientRequest.post(`/threads/${threadId}/messages`).pipe(
    HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text }] }),
    HttpClient.execute,
  );

const finishedIn = (threadId: string) =>
  eventsIn(threadId).pipe(
    Effect.filterOrFail((events) => events.at(-1)?.type === "turn-finished"),
    soon,
  );

it.live("answers in a thread with main up to the end of its message's turn", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      {
        id: "booked",
        match: { textContains: "Book the 9:00." },
        reply: [{ type: "text", text: "Booked." }],
      },
      {
        id: "weather",
        match: { textContains: "weather" },
        reply: [{ type: "text", text: "Dry and cold." }],
      },
      { id: "flights", reply: [{ type: "text", text: "ANA 15 at 9:00." }] },
    ]);

    yield* Effect.gen(function* () {
      yield* send("Find flights to Kyoto.");
      yield* finishedTurn;
      yield* send("What's the weather like?");
      yield* eventsOnce((events) => events.length === 6);

      const thread = yield* startThread(yield* eventAt(3));
      yield* sendTo(thread, "Book the 9:00.");
      const events = yield* finishedIn(thread);

      expect(types(events)).toEqual(["input", "model-responded", "turn-finished"]);
      expect(events[1]?.data).toMatchObject({ content: [{ type: "text", text: "Booked." }] });
      expect(yield* finishedTurn).toHaveLength(6);
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));

    const asked = JSON.stringify((yield* calls(url)).at(-1));

    expect(asked).toContain("Find flights to Kyoto.");
    expect(asked).toContain("ANA 15 at 9:00.");
    expect(asked).toContain("Book the 9:00.");
    expect(asked).not.toContain("weather");
    expect(asked).not.toContain("Dry and cold.");
  }).pipe(Effect.scoped),
);

it.live("stops a message sent just before, whether or not a worker has it yet", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "slow", reply: [{ type: "text", text: "Too late." }], timing: { ttftMs: 30_000 } },
    ]);

    yield* Effect.gen(function* () {
      yield* send("Hi.");
      expect((yield* stop).status).toBe(204);

      const events = yield* finishedTurn;

      expect(types(events)).toEqual(["input", "turn-finished"]);
      expect(events[1]?.data).toEqual({ reason: "stopped" });
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));
  }).pipe(Effect.scoped),
);

it.live("stops a message in a thread while main is still working on the one it's about", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "slow", reply: [{ type: "text", text: "Too late." }], timing: { ttftMs: 30_000 } },
    ]);

    yield* Effect.gen(function* () {
      yield* send("Find flights to Kyoto.");
      yield* soon(Effect.filterOrFail(calls(url), (asked) => asked.length > 0));

      const thread = yield* startThread(yield* eventAt(1));
      yield* sendTo(thread, "Book the 9:00.");
      expect((yield* stopIn(thread)).status).toBe(204);

      const events = yield* finishedIn(thread);

      expect(types(events)).toEqual(["input", "turn-finished"]);
      expect(events[1]?.data).toEqual({ reason: "stopped" });
      expect(types(yield* log)).toEqual(["input"]);
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));

    expect(yield* calls(url)).toHaveLength(1);
  }).pipe(Effect.scoped),
);

it.live("stops a message while every worker is busy elsewhere", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "quick", times: 1, reply: [{ type: "text", text: "ANA 15 at 9:00." }] },
      { id: "slow", reply: [{ type: "text", text: "Too late." }], timing: { ttftMs: 30_000 } },
    ]);

    yield* Effect.gen(function* () {
      yield* send("Find flights to Kyoto.");
      yield* finishedTurn;

      const thread = yield* startThread(yield* eventAt(1));
      yield* send("What's the weather like?");
      yield* soon(Effect.filterOrFail(calls(url), (asked) => asked.length === 2));
      yield* sendTo(thread, "Book the 9:00.");
      expect((yield* stopIn(thread)).status).toBe(204);

      const events = yield* finishedIn(thread);

      expect(types(events)).toEqual(["input", "turn-finished"]);
      expect(events[1]?.data).toEqual({ reason: "stopped" });
      expect((yield* log).at(-1)?.type).toBe("input");
    }).pipe(
      Effect.provide(
        Lumkin(url, NewWorkspace).pipe(
          Layer.provide(
            ConfigProvider.layerAdd(ConfigProvider.fromUnknown({ LUMKIN_WORKERS: "1" }), {
              asPrimary: true,
            }),
          ),
        ),
      ),
    );
  }).pipe(Effect.scoped),
);

it.live("answers a message sent after the stop, with main's reply before the stopped one", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      {
        id: "booked",
        match: { textContains: "Book the 10:00." },
        reply: [{ type: "text", text: "Booked." }],
      },
      {
        id: "flights",
        reply: [{ type: "text", text: "ANA 15 or JAL 107." }],
        timing: { ttftMs: 2_000 },
      },
    ]);

    yield* Effect.gen(function* () {
      yield* send("Find flights to Kyoto.");
      yield* soon(Effect.filterOrFail(calls(url), (asked) => asked.length > 0));

      const thread = yield* startThread(yield* eventAt(1));
      yield* sendTo(thread, "Book the 9:00.");
      yield* stopIn(thread);
      yield* sendTo(thread, "Book the 10:00.");

      const events = yield* eventsIn(thread).pipe(
        Effect.filterOrFail((events) => events.some(({ type }) => type === "model-responded")),
        soon,
        Effect.andThen(finishedIn(thread)),
      );

      expect(types(events)).toEqual([
        "input",
        "turn-finished",
        "input",
        "model-responded",
        "turn-finished",
      ]);
      expect(events[1]?.data).toEqual({ reason: "stopped" });
      expect(events[4]?.data).toEqual({ reason: "done" });
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));

    const asked = JSON.stringify((yield* calls(url)).at(-1));
    const places = [
      "Find flights",
      "ANA 15",
      "Book the 9:00.",
      "You were stopped",
      "Book the 10:00.",
    ];

    expect(places.map((words) => asked.indexOf(words))).not.toContain(-1);
    expect(places.toSorted((a, b) => asked.indexOf(a) - asked.indexOf(b))).toEqual(places);
  }).pipe(Effect.scoped),
);

it.live("keeps a stopped message's file, which is in the workspace for the next one", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const { url } = yield* startEmulator([
      {
        id: "read",
        match: { textContains: "What did I send?" },
        reply: [{ type: "text", text: "Rows." }],
      },
      {
        id: "flights",
        reply: [{ type: "text", text: "ANA 15." }],
        timing: { ttftMs: 1_000 },
      },
    ]);

    yield* Effect.gen(function* () {
      const { hash } = yield* HttpClientRequest.post("/files").pipe(
        HttpClientRequest.bodyText("1,2,3", "text/csv"),
        HttpClient.execute,
        Effect.flatMap((response) => response.json),
        Effect.flatMap(Schema.decodeUnknownEffect(Schema.Struct({ hash: Schema.String }))),
      );
      yield* send("Find flights to Kyoto.");
      yield* soon(Effect.filterOrFail(calls(url), (asked) => asked.length > 0));

      const thread = yield* startThread(yield* eventAt(1));
      yield* HttpClientRequest.post(`/threads/${thread}/messages`).pipe(
        HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "file", hash, name: "rows.csv" }] }),
        HttpClient.execute,
      );
      yield* stopIn(thread);
      yield* sendTo(thread, "What did I send?");
      yield* eventsIn(thread).pipe(
        Effect.filterOrFail((events) => events.some(({ type }) => type === "model-responded")),
        soon,
      );

      expect(
        yield* fs.readFileString(`${directory}/workspace/attachments/${hash.slice(0, 8)}/rows.csv`),
      ).toBe("1,2,3");
    }).pipe(Effect.provide(Lumkin(url, localIn(directory))));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live(
  "hands a message to a thread, which answers it from main up to there, and ends main's turn",
  () =>
    Effect.gen(function* () {
      const { url } = yield* startEmulator([
        {
          id: "hand-off",
          times: 1,
          reply: [{ type: "tool_call", name: "thread__reply", arguments: { messageId: 1 } }],
        },
        { id: "answer", reply: [{ type: "text", text: "ANA 15 at 9:00." }] },
      ]);

      yield* Effect.gen(function* () {
        yield* send("Find flights to Kyoto.");
        const main = yield* finishedTurn;

        expect(types(main).filter((type) => type === "model-responded")).toHaveLength(1);
        expect(main.find(({ type }) => type === "tool-finished")?.data).toMatchObject({
          isError: false,
        });

        const { threads } = yield* HttpClient.get("/threads/main/events").pipe(
          Effect.flatMap((response) => response.json),
          Effect.flatMap(
            Schema.decodeUnknownEffect(
              Schema.Struct({ threads: Schema.Array(Schema.Struct({ id: Schema.String })) }),
            ),
          ),
        );
        const events = yield* finishedIn(threads[0]?.id ?? "");

        expect(types(events)).toEqual(["model-responded", "turn-finished"]);
        expect(events[0]?.data).toMatchObject({
          content: [{ type: "text", text: "ANA 15 at 9:00." }],
        });
      }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));

      const [handing, answering] = yield* calls(url);

      expect(answering.tools).toEqual(handing.tools);
      expect(answering.messages).toEqual([
        ...handing.messages,
        {
          role: "developer",
          parts: [
            {
              type: "text",
              text: "You're in a thread forked from message 1. thread__reply doesn't work here.",
            },
          ],
        },
      ]);
    }).pipe(Effect.scoped),
);

it.live("hands a message to a thread after the owner writes again while it's decided", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      {
        id: "hand-off",
        times: 2,
        timing: { ttftMs: 1000 },
        reply: [{ type: "tool_call", name: "thread__reply", arguments: { messageId: 1 } }],
      },
      { id: "answer", reply: [{ type: "text", text: "Here's a plan." }] },
    ]);

    yield* Effect.gen(function* () {
      yield* send("Plan five days in Karuizawa and Hakone.");
      yield* Effect.sleep("300 millis");
      yield* send("And seven days in Taiwan in January.");
      const main = yield* finishedTurn;

      expect(types(main)).toEqual([
        "input",
        "input",
        "model-responded",
        "tool-started",
        "tool-finished",
        "turn-finished",
      ]);
      const { threads } = yield* HttpClient.get("/threads/main/events").pipe(
        Effect.flatMap((response) => response.json),
        Effect.flatMap(
          Schema.decodeUnknownEffect(
            Schema.Struct({ threads: Schema.Array(Schema.Struct({ id: Schema.String })) }),
          ),
        ),
      );
      const thread = threads[0]?.id ?? "";

      expect(main[4]?.data).toMatchObject({
        content: [
          {
            type: "text",
            text: `Message 1 is being answered in thread ${thread}. Don't answer it in main.`,
          },
        ],
        isError: false,
      });
      expect(types(yield* finishedIn(thread))).toEqual(["model-responded", "turn-finished"]);
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace)));
  }).pipe(Effect.scoped),
);

it.live("summarises a thread's part of main in the thread, leaving main as it was", () =>
  Effect.gen(function* () {
    const first = `Trip plans: ${"Kyoto in spring. ".repeat(10)}`;
    const second = `Hotel: ${"Gion, two nights. ".repeat(4500)}`;
    const { url } = yield* startEmulator([
      {
        id: "summary",
        match: { textContains: "Summarise the thread above" },
        reply: [{ type: "text", text: "The owner is planning Kyoto in spring." }],
      },
      { id: "answer", reply: [{ type: "text", text: "Noted." }] },
    ]);

    yield* Effect.gen(function* () {
      yield* send(first);
      yield* finishedTurn;

      const thread = yield* startThread(yield* eventAt(1));
      yield* sendTo(thread, second);
      const events = yield* finishedIn(thread);

      expect(types(events)).toEqual(["input", "compacted", "model-responded", "turn-finished"]);
      expect(events[1]?.data).toMatchObject({ upTo: 4 });
      expect(types(yield* finishedTurn)).toEqual(["input", "model-responded", "turn-finished"]);
    }).pipe(Effect.provide(Lumkin(url, NewWorkspace, 29_000)));
  }).pipe(Effect.scoped),
);
