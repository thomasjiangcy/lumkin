import { readdir } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { Clock, Duration, Effect, Option, Redacted, Stream } from "effect";
import { SqlClient } from "effect/sql";

import { AnthropicApi } from "#connections/anthropic-api.ts";
import { operatorId } from "#control/members.ts";
import { upload } from "#files/uploads.ts";
import { ownerId } from "#people.ts";
import { build } from "#nooks/building.ts";
import { buildsOf } from "#nooks/builds.ts";
import { draftFolder, readDraft } from "#nooks/draft.ts";
import { addNook, nooksNamed, nooksOf, updateNook } from "#nooks/nooks.ts";
import { goBackTo } from "#nooks/publishing.ts";
import { nextOnTelegram } from "../../next-on-telegram.ts";
import { recordSent, threadFor } from "#external/threads.ts";
import { readEvents } from "#thread/events.ts";
import { sendMessage } from "#thread/threads.ts";
import { makeNook } from "#tools/nooks.ts";
import { calls, setRules } from "../emulator.ts";
import { main, side } from "../new-database.ts";
import { soon } from "../waiting.ts";
import { seqs } from "./publishing-things.ts";
import { calling, says, send, withLumkin } from "./chatting.ts";
import { things } from "./sample-nook.ts";

const look = JSON.stringify({ ...JSON.parse(things["look.json"] ?? ""), asked: "Green" });

const writing = Object.entries({ ...things, "look.json": look }).map(([path, content]) =>
  calling("workspace__write", { path, content }),
);
const looking = calling("nook__look", { samples: false, views: [{ screen: "phone" }] });
const publishing = calling("nook__publish", { summary: "Made it", nothing_to_note: true });

const asking = (more: object = {}) =>
  calling("nook__make", {
    nook: "Things",
    new: { identifier: "things", about: "Things to do", scene: "reading" },
    brief: "A list of things to do.",
    ...more,
  });

const builder = (...reply: ReadonlyArray<unknown>) => [
  {
    id: "builder-says",
    match: { tool: "nook__publish", hasToolResult: true },
    reply: [says("Your list is ready.")],
  },
  { id: "builder", match: { tool: "nook__publish" }, reply },
];

const chat = (...reply: ReadonlyArray<unknown>) => [
  { id: "chat-says", match: { hasToolResult: true }, reply: [says("I'm on it.")] },
  { id: "chat", match: { textContains: "list" }, reply },
  { id: "small-talk", match: {}, reply: [says("Four.")] },
];

const nook = Effect.gen(function* () {
  const [found] = yield* nooksNamed(yield* operatorId, "things");

  return yield* Effect.fromNullishOr(found);
});

const fromNook = (threadId: string, state: string) =>
  readEvents(threadId).pipe(
    Effect.map((events) =>
      events.findLast((event) => event.type === "sent" && event.data.nook?.state === state),
    ),
    Effect.filterOrFail((sent) => sent !== undefined),
    soon,
  );

const quietFor = Effect.fnUntraced(function* (threadId: string, time: Duration.Input) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`drop trigger events_never_change`;
  yield* sql`
    update events set created_at = created_at - ${Duration.toMillis(time)}
    where thread_id = ${threadId}
  `;
});

describe("asking for a nook", { concurrent: false }, () => {
  it.live("makes a nook while the chat goes on, and says so there when it's ready", () =>
    withLumkin([...builder(...writing, looking, publishing), ...chat(asking())], (url) =>
      Effect.gen(function* () {
        yield* send(main, "Could I have a list of things to do?");
        const { id } = yield* nook.pipe(soon);

        yield* readEvents(main).pipe(
          Effect.filterOrFail((events) => events.at(-1)?.type === "turn-finished"),
          soon,
        );

        yield* send(main, "What's 2 + 2?");
        const sent = yield* fromNook(main, "published");
        const [build] = yield* buildsOf(id);
        const events = yield* readEvents(main);
        const answered = events.findIndex(
          ({ type, data }) => type === "model-responded" && JSON.stringify(data).includes("Four."),
        );

        expect(sent).toMatchObject({
          data: {
            nook: { id, name: "Things", threadId: build?.threadId, state: "published" },
            content: [says("Your list is ready.")],
          },
        });
        expect(answered).toBeGreaterThan(0);
        expect(answered).toBeLessThan(events.findIndex((event) => event.id === sent?.id));
        expect(events.at(-1)?.type).toBe("turn-finished");
        expect(events.find((event) => event.type === "tool-finished")?.data).toMatchObject({
          thread: build?.threadId,
        });

        const [given] = yield* readEvents(build?.threadId ?? "");

        expect(JSON.stringify(given)).toContain("> Could I have a list of things to do?");
        yield* send(main, "Thanks for the list!");
        yield* calls(url).pipe(
          Effect.filterOrFail((all) =>
            JSON.stringify(all.at(-1).messages).includes(
              "It's ready. They were sent this, with the link.",
            ),
          ),
          soon,
        );
      }),
    ),
  );

  it.live("says it's ready by the name the nook has by then", () =>
    withLumkin(
      [...builder(calling("nook__ask", { question: "By aisle?" })), ...chat(asking())],
      (url) =>
        Effect.gen(function* () {
          yield* send(main, "Could I have a list of things to do?");
          expect(yield* fromNook(main, "asking")).toMatchObject({
            data: { nook: { name: "Things" } },
          });
          const { id, ownerId } = yield* nook;

          yield* updateNook({ id, ownerId }, { name: "Shopping" });
          yield* setRules(url, [
            {
              id: "answered",
              match: { tool: "nook__publish", textContains: "By aisle, yes." },
              times: 1,
              reply: [...writing, looking, publishing],
            },
            ...builder(says("Your list is ready.")),
            ...chat(asking({ nook: "Shopping", new: undefined, brief: "By aisle, yes." })),
          ]);
          yield* send(main, "Yes, a list by aisle.");
          expect(yield* fromNook(main, "published")).toMatchObject({
            data: { nook: { id, name: "Shopping" } },
          });
          expect(yield* buildsOf(id)).toHaveLength(1);
        }),
    ),
  );

  it.live("goes on in the same thread within the hour, and starts another after that", () =>
    withLumkin([...builder(...writing, looking, publishing), ...chat(asking())], (url) =>
      Effect.gen(function* () {
        yield* send(main, "Could I have a list of things to do?");
        yield* fromNook(main, "published");
        const { id } = yield* nook;
        const change = { nook: "things", brief: "Blue, please.", new: undefined };
        const bluer = calling("workspace__write", {
          path: "page.css",
          content: "h1 { gap: 1px; }\n",
        });

        yield* setRules(url, [...builder(bluer, looking, publishing), ...chat(asking(change))]);
        yield* send(main, "Make the list blue.");
        yield* readEvents(main).pipe(
          Effect.filterOrFail(
            (events) => events.filter(({ type }) => type === "sent").length === 2,
          ),
          soon,
        );
        const [first, ...others] = yield* buildsOf(id);

        expect(others).toEqual([]);
        yield* goBackTo(id, yield* operatorId, 1, { withData: false });
        yield* setRules(url, [...builder(looking, publishing), ...chat(asking(change))]);
        yield* send(main, "Tidy the list.");
        yield* readEvents(main).pipe(
          Effect.filterOrFail(
            (events) => events.filter(({ type }) => type === "sent").length === 3,
          ),
          soon,
        );
        expect(yield* seqs(id)).toHaveLength(3);
        expect((yield* readDraft(id)).files["page.css"]).toBe(things["page.css"]);
        yield* quietFor(first?.threadId ?? "", "2 hours");
        yield* setRules(url, [
          ...builder(
            { ...bluer, arguments: { path: "page.css", content: "h1 { gap: 2px; }\n" } },
            looking,
            publishing,
          ),
          ...chat(asking(change)),
        ]);
        yield* send(main, "Make the list bluer.");
        yield* readEvents(main).pipe(
          Effect.filterOrFail(
            (events) => events.filter(({ type }) => type === "sent").length === 4,
          ),
          soon,
        );
        const builds = yield* buildsOf(id);
        const [given] = yield* readEvents(builds[1]?.threadId ?? "");

        expect(builds).toHaveLength(2);
        expect(JSON.stringify((yield* calls(url)).at(-3).messages)).not.toContain(
          "# designing-nooks",
        );
        expect(JSON.stringify(given)).toContain(
          `Built and changed before in thread ${first?.threadId}`,
        );
      }),
    ),
  );

  it.live("asks in the Telegram chat it came from, and takes the answer to the builder", () =>
    withLumkin(
      [...builder(calling("nook__ask", { question: "By aisle?" })), ...chat(asking())],
      (url) =>
        Effect.gen(function* () {
          const since = yield* Clock.currentTimeMillis;
          const { threadId } = yield* threadFor("telegram", "42", "private");

          yield* send(threadId, "Could I have a list of things to do?");
          yield* fromNook(threadId, "asking");
          expect((yield* readEvents(main)).filter(({ type }) => type === "sent")).toEqual([]);
          const shown = Effect.gen(function* () {
            const next = Option.getOrThrow(yield* nextOnTelegram(threadId, since));

            yield* recordSent({
              externalThreadId: next.externalThreadId,
              externalId: next.eventId,
              eventId: next.eventId,
              part: 0,
            });

            return next.kind === "reply" ? (next.part.withButtons ?? next.part.html) : next.kind;
          });

          expect([yield* shown, yield* shown]).toEqual([
            "I'm on it.",
            "<b>Things</b>\n\nBy aisle?",
          ]);

          yield* setRules(url, [
            {
              id: "answered",
              match: { tool: "nook__publish", textContains: "By aisle, yes." },
              times: 1,
              reply: [...writing, looking, publishing],
            },
            ...builder(says("Your list is ready.")),
            ...chat(asking({ new: undefined, brief: "By aisle, yes." })),
          ]);
          yield* send(threadId, "Yes, a list by aisle.");
          yield* fromNook(threadId, "published");
          const { id } = yield* nook;
          const builds = yield* buildsOf(id);

          expect(builds).toHaveLength(1);
          expect([yield* shown, yield* shown]).toEqual([
            "I'm on it.",
            {
              html: "Your list is ready.",
              links: [
                { name: "Things", text: "Open Things", url: `https://lumkin.test/nooks/${id}` },
              ],
            },
          ]);
        }),
    ),
  );

  it.live("keeps the files they send, and starts over only for a redesign", () =>
    withLumkin([...builder(...writing, looking, publishing), ...chat(says("Sure."))], () =>
      Effect.gen(function* () {
        const author = yield* ownerId();
        const sendFile = Effect.fnUntraced(function* (words: string) {
          const file = yield* upload(Stream.make(new TextEncoder().encode(words)), "text/plain");

          yield* sendMessage(main, author, [
            { type: "text", text: words },
            { type: "file", ...file, name: "things.txt" },
          ]);
        });
        const make = (callId: string, more: object = {}) =>
          makeNook.run(
            {
              nook: "Things",
              new: { identifier: "things", about: "Things to do", scene: "reading" },
              brief: callId,
              ...more,
            },
            { threadId: main, callId },
          );
        const changed = { new: undefined };
        const attached = Effect.gen(function* () {
          const { id } = yield* nook;
          const folder = join(yield* draftFolder(id), "attachments");

          return yield* Effect.promise(() => readdir(folder));
        });

        yield* sendFile("Bread");
        yield* make("one");
        yield* make("one");
        yield* fromNook(main, "published");
        const { id } = yield* nook;

        expect(yield* buildsOf(id)).toHaveLength(1);
        expect(yield* attached).toHaveLength(1);
        yield* sendFile("Milk");
        yield* make("two", changed);
        yield* attached.pipe(
          Effect.filterOrFail((names) => names.length === 2),
          soon,
        );
        yield* readEvents(main).pipe(
          Effect.filterOrFail(
            (events) => events.filter(({ type }) => type === "sent").length === 2,
          ),
          soon,
        );
        expect(yield* buildsOf(id)).toHaveLength(1);
        yield* make("three", { ...changed, redesign: true });
        expect(yield* buildsOf(id)).toMatchObject([{ designs: true }, { designs: true }]);
      }),
    ),
  );

  it.live("has the strongest model make a new one, and the everyday one change it", () =>
    withLumkin([], (url) =>
      Effect.gen(function* () {
        const { connect } = yield* AnthropicApi;

        yield* connect({ url, key: Redacted.make("test"), model: "claude-x" });
        const nookId = yield* addNook({
          ownerId: yield* operatorId,
          name: "Things",
          identifier: "things",
          about: "Things to do",
          scene: "ticking",
        });

        yield* build({
          nookId,
          from: { threadId: main, message: 1 },
          brief: "A list.",
          words: [],
        });
        const [first] = yield* buildsOf(nookId);

        expect([first?.model.name, first?.otherModel?.name]).toEqual([
          "claude-opus-5-6",
          "claude-x",
        ]);
      }),
    ),
  );

  it.live("says so when it can't be finished", () =>
    withLumkin(
      [
        { id: "stops", match: { tool: "nook__publish" }, reply: [says("The page can't do that.")] },
        ...chat(asking()),
      ],
      (url) =>
        Effect.gen(function* () {
          const since = yield* Clock.currentTimeMillis;

          yield* send(main, "Could I have a list of things to do?");
          expect(yield* fromNook(main, "failed")).toMatchObject({
            data: { nook: { state: "failed" }, content: [] },
          });
          const { threadId } = yield* threadFor("telegram", "42", "private");

          yield* setRules(url, [
            {
              id: "refused",
              match: { tool: "nook__publish" },
              error: { status: 429, message: "No quota.", code: "insufficient_quota" },
            },
            ...chat(asking({ new: undefined })),
          ]);
          yield* send(threadId, "Try the list again.");
          yield* fromNook(threadId, "failed");
          yield* recordSent({
            externalThreadId: Option.getOrThrow(yield* nextOnTelegram(threadId, since))
              .externalThreadId,
            externalId: "1",
            eventId: Option.getOrThrow(yield* nextOnTelegram(threadId, since)).eventId,
            part: 0,
          });
          expect(Option.getOrThrow(yield* nextOnTelegram(threadId, since))).toMatchObject({
            part: {
              html: "Things didn't finish. Your OpenAI account is out of credit or over its limit.",
            },
          });
        }),
    ),
  );

  it.live("goes back, deletes and brings back, and never guesses a name", () =>
    withLumkin([...builder(...writing, looking, publishing), ...chat(asking())], (url) =>
      Effect.gen(function* () {
        const told = Effect.fnUntraced(function* (...reply: ReadonlyArray<unknown>) {
          const before = (yield* readEvents(main)).length;

          yield* setRules(url, chat(...reply));
          yield* send(main, "About the list.");
          const events = yield* readEvents(main).pipe(
            Effect.map((events) => events.slice(before)),
            Effect.filterOrFail((events) => events.at(-1)?.type === "turn-finished"),
            soon,
          );

          return events.flatMap((event) =>
            event.type === "tool-finished"
              ? event.data.content.flatMap((part) => (part.type === "text" ? [part.text] : []))
              : [],
          );
        });

        yield* send(main, "Could I have a list of things to do?");
        yield* fromNook(main, "published");
        expect(yield* told(asking({ nook: "Thingz", new: undefined }))).toEqual([
          "There's no nook called Thingz. They have: Things.",
        ]);
        expect(yield* told(asking())).toEqual(["There's already a nook called Things."]);
        expect(yield* told(asking({ messages: [999] }))).toEqual([
          "They sent no message with id 999 here.",
        ]);
        expect(yield* told(calling("nook__go_back", { nook: "Things" }))).toEqual([
          expect.stringMatching(/^1: Made it \(\d{4}-\d\d-\d\dT\d\d:\d\d\)\. In use\.$/),
        ]);
        expect(yield* told(calling("nook__go_back", { nook: "Things", version: 7 }))).toEqual([
          "There's no such version.",
        ]);
        expect(yield* told(calling("nook__delete", { nook: "Things" }))).toEqual([
          "Things is deleted. It can be brought back for 30 days.",
        ]);
        const me = yield* operatorId;

        expect(yield* nooksOf(me)).toEqual([]);
        expect(yield* told(calling("nook__go_back", { nook: "Things" }))).toEqual([
          "Things is back, with its data.",
        ]);
        expect((yield* nooksOf(me)).map(({ name }) => name)).toEqual(["Things"]);
      }),
    ),
  );

  it.live("is only for people's own chats", () =>
    withLumkin([{ id: "hi", match: {}, reply: [says("Hi.")] }], (url) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const group = yield* threadFor("telegram", "-100", "shared");
        const own = yield* threadFor("telegram", "42", "private");

        yield* sql`insert into automations ${sql.insert({
          id: "00000000-0000-4000-8000-000000000011",
          thread_id: main,
          name: "Bins",
          instructions: "Remind us.",
          trigger: "{}",
          enabled_at: 0,
          created_at: 0,
          changed_at: 0,
        })}`;
        yield* sql`insert into automation_runs ${sql.insert({
          id: "00000000-0000-4000-8000-000000000012",
          automation_id: "00000000-0000-4000-8000-000000000011",
          thread_id: side,
          due_at: 0,
          created_at: 0,
        })}`;
        const has: Array<ReadonlyArray<string>> = [];

        for (const threadId of [main, own.threadId, group.threadId, side]) {
          yield* send(threadId, "Hi.");
          yield* readEvents(threadId).pipe(
            Effect.filterOrFail((events) => events.at(-1)?.type === "turn-finished"),
            soon,
          );
          const { tools } = (yield* calls(url)).at(-1);

          has.push(tools.filter((name: string) => name.startsWith("nook__")));
        }
        const all = ["nook__make", "nook__update", "nook__go_back", "nook__share", "nook__delete"];

        expect(has).toEqual([all, all, [], []]);
      }),
    ),
  );
});
