import { readFileSync } from "node:fs";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, FileSystem, Schema } from "effect";
import type { Page } from "playwright-core";

import { calls, setRules, startEmulator } from "../integration/emulator.ts";
import { eventually } from "../integration/home.ts";
import { signedUpPage } from "./browser.ts";
import { longestToPrepare, ownersFolder, serve } from "./lumkin.ts";

const story = Array.from({ length: 16 }, (_, n) => `Page ${n + 1} of the story.`).join(" ");
const command = "echo started >> note.txt; sleep 7; echo finished >> note.txt";

const Thread = Schema.Struct({ id: Schema.String });
const Events = Schema.Struct({
  events: Schema.Array(Schema.Struct({ id: Schema.String, type: Schema.String })),
});

const call = (page: Page, url: string, method: "GET" | "POST", path: string, data?: unknown) =>
  Effect.promise(async (): Promise<unknown> => {
    const response = await page.request.fetch(`${url}${path}`, {
      method,
      headers: { origin: url },
      ...(data === undefined ? {} : { data }),
    });
    expect(response.ok(), `${method} ${path}: ${response.status()}`).toBe(true);
    const body = await response.text();

    return body === "" ? undefined : JSON.parse(body);
  });

const message = (text: string) => ({ content: [{ type: "text", text }] });

const eventsOf = (page: Page, url: string, thread: string) =>
  call(page, url, "GET", `/threads/${thread}/events`).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Events)),
    Effect.map(({ events }) => events),
    Effect.orDie,
  );

const count = (events: ReadonlyArray<{ readonly type: string }>, type: string) =>
  events.filter((event) => event.type === type).length;

it.live(
  "finishes a command before it stops, and picks up the rest when it's back",
  () =>
    Effect.gen(function* () {
      const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const emulator = yield* startEmulator(
        [
          { id: "story", match: { textContains: "story" }, reply: [{ type: "text", text: story }] },
          {
            id: "command",
            match: { textContains: "Write it down.", hasToolResult: false },
            reply: [{ type: "tool_call", name: "workspace__shell", arguments: { command } }],
          },
          { id: "answer", match: {}, reply: [{ type: "text", text: "It's written down." }] },
        ],
        120,
      );
      const first = yield* serve({ LUMKIN_DATA_DIR: directory });
      const page = yield* signedUpPage(directory, first.url, emulator.url);
      const note = Effect.sync(() =>
        readFileSync(`${ownersFolder(directory)}/workspace/note.txt`, "utf8"),
      );
      const asked = (words: string) =>
        Effect.map(
          calls(emulator.url),
          (all) => all.filter((one) => JSON.stringify(one).includes(words)).length,
        );

      const greeting = (yield* eventsOf(page, first.url, "main")).find(
        ({ type }) => type === "sent",
      );
      const { id: side } = yield* call(page, first.url, "POST", "/threads", {
        parentEventId: greeting?.id,
      }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Thread)));
      yield* first.canRunCommands;
      yield* call(page, first.url, "POST", "/threads/main/messages", message("Write it down."));
      yield* eventually(Effect.catchDefect(note, () => Effect.fail("not started")));
      yield* call(
        page,
        first.url,
        "POST",
        `/threads/${side}/messages`,
        message("Tell me a story."),
      );
      yield* eventually(Effect.filterOrFail(asked("Tell me a story."), (times) => times === 1));
      expect(yield* note).toBe("started\n");

      const stopped = yield* Effect.forkScoped(first.stop);
      yield* Effect.sleep("1 second");
      yield* call(page, first.url, "POST", "/threads/main/messages", message("Thanks."));
      const { code, stderr } = yield* Fiber.join(stopped);

      expect(code).toBe(0);
      expect(stderr).toContain("Finishing what can't be cut off");
      expect(yield* note).toBe("started\nfinished\n");

      const second = yield* serve({ LUMKIN_DATA_DIR: directory });
      const settled = (thread: string) =>
        eventually(
          Effect.filterOrFail(
            eventsOf(page, second.url, thread),
            (events) => events.at(-1)?.type === "turn-finished",
          ),
        );
      const [mainEvents, sideEvents] = yield* Effect.all([settled("main"), settled(side)], {
        concurrency: "unbounded",
      });

      expect(count(mainEvents, "input")).toBe(2);
      expect(count(sideEvents, "model-responded")).toBe(1);
      expect(yield* note).toBe("started\nfinished\n");
      expect(yield* asked("its outcome is unknown")).toBe(0);
      expect(yield* asked("Tell me a story.")).toBe(2);

      yield* setRules(emulator.url, [
        {
          id: "long",
          match: {},
          reply: [
            {
              type: "tool_call",
              name: "workspace__shell",
              arguments: { command: "echo again >> note.txt; sleep 60" },
            },
          ],
        },
      ]);
      yield* call(page, second.url, "POST", "/threads/main/messages", message("Take your time."));
      yield* eventually(Effect.filterOrFail(note, (words) => words.endsWith("again\n")));
      const stopping = yield* Effect.forkScoped(second.stop);
      yield* Effect.sleep("500 millis");
      expect(stopping.pollUnsafe()).toBeUndefined();
      const [took] = yield* Effect.timed(second.stop);
      expect(Duration.toSeconds(took)).toBeLessThan(10);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  Duration.toMillis(longestToPrepare) + 60_000,
);
