import { randomUUID } from "node:crypto";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { SqlClient } from "effect/sql";

import { Control } from "#control/control.ts";
import { operatorId } from "#control/members.ts";
import { dataDirectory } from "#data-directory.ts";
import { localInData } from "../local-workspaces.ts";
import * as LocalFiles from "#files/local.ts";
import { build as ask } from "#nooks/building.ts";
import { buildIn, buildsOf, setBase, setState } from "#nooks/builds.ts";
import { callNook } from "#nooks/calls.ts";
import type { Files } from "#nooks/check.ts";
import { draftFolder, pageOf, readDraft } from "#nooks/draft.ts";
import { addNook } from "#nooks/nooks.ts";
import { goBackTo } from "#nooks/publishing.ts";
import { runQuery } from "#query/run.ts";
import { readEvents } from "#thread/events.ts";
import { inProcess, Wakeup } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { publish } from "#tools/build-nooks.ts";
import { toListeners } from "#updates.ts";
import { Workers } from "#workers.ts";
import { calls, ConnectedToEmulator, setRules, startEmulator } from "../emulator.ts";
import { inNewDataDirectory, main, ServerDatabase } from "../new-database.ts";
import { soon } from "../waiting.ts";
import { calling, hearing, says } from "./chatting.ts";
import { seqs } from "./publishing-things.ts";
import { things } from "./sample-nook.ts";

const Lumkin = (url: string) =>
  Workers.pipe(
    Layer.provide([ConnectedToEmulator(url), toWorkers]),
    Layer.provideMerge(localInData),
    Layer.provideMerge([inProcess, toListeners]),
    Layer.provideMerge(
      inNewDataDirectory(Layer.mergeAll(ServerDatabase, LocalOutputs.layer, LocalFiles.layer)),
    ),
    Layer.provideMerge(NodeFileSystem.layer),
  );

const writing = (files: Files) =>
  Object.entries(files).map(([path, content]) => calling("workspace__write", { path, content }));

const looking = calling("nook__look", { samples: false, views: [{ screen: "phone" }] });
const publishing = calling("nook__publish", { summary: "Made it" });

const asked = (look: string) => ({ ...things, "look.json": look });

const free = asked(JSON.stringify({ ...JSON.parse(things["look.json"] ?? ""), asked: "Green" }));

const saying = (text: string) => ({
  id: "says",
  match: { hasToolResult: true },
  reply: [{ type: "text", text }],
});

const doing = (...reply: ReadonlyArray<unknown>) => ({
  id: "does",
  match: { hasToolResult: false },
  reply,
});

const builderCalls = (url: string) =>
  Effect.map(calls(url), (all) => all.filter(({ tools }) => tools.includes("nook__publish")));

const newNook = (name = "Things") =>
  Effect.gen(function* () {
    const ownerId = yield* operatorId;
    const nookId = yield* addNook({
      ownerId,
      name,
      identifier: name.toLowerCase(),
      about: "Things to do",
      scene: "ticking",
    });

    return { nookId, ownerId };
  });

const build = (nookId: string, brief = "A list of things to do.") =>
  ask({
    nookId,
    from: { threadId: main, message: 12 },
    brief,
    words: ["Can you make me a list?\nNothing fancy."],
  });

const ended = (threadId: string) =>
  readEvents(threadId).pipe(
    Effect.filterOrFail((events) => events.at(-1)?.type === "turn-finished"),
    soon,
  );

const results = (threadId: string) =>
  Effect.map(ended(threadId), (events) =>
    events.flatMap((event) =>
      event.type === "tool-finished"
        ? [
            event.data.content
              .map((part) => (part.type === "text" ? part.text : "(picture)"))
              .join("\n"),
          ]
        : [],
    ),
  );

const stateOf = (threadId: string) =>
  Effect.map(buildIn(threadId), (found) => Option.getOrThrow(found).state);

const withLumkin = <A, E, R>(
  rules: ReadonlyArray<unknown>,
  test: (url: string) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([hearing(says("OK.")), ...rules]);

    return yield* test(url).pipe(Effect.provide(Lumkin(url)));
  });

describe("building a nook", { concurrent: false }, () => {
  it.live("builds a nook from start to finish, then changes it from where it was", () =>
    withLumkin(
      [saying("Your list is ready."), doing(...writing(free), looking, publishing)],
      (url) =>
        Effect.gen(function* () {
          const { nookId, ownerId } = yield* newNook();
          const threadId = yield* build(nookId);
          const shown = yield* results(threadId);

          expect(shown.at(-1)).toBe("Published. What you say now is sent to them, with the link.");
          expect(shown.at(-2)).toMatch(
            /^1\. phone\n\d+ words, smallest text 16 px[\s\S]*\(picture\)$/,
          );
          expect(yield* stateOf(threadId)).toBe("published");
          expect(yield* seqs(nookId)).toEqual(["1 Made it, live"]);

          const call = (yield* readEvents(threadId)).findLast(
            ({ type }) => type === "tool-finished",
          );
          const callId = call?.type === "tool-finished" ? call.data.toolCallId : "";

          yield* setState(threadId, "building");
          expect(yield* publish.run({ summary: "Made it" }, { threadId, callId })).toMatchObject([
            { text: shown.at(-1) },
          ]);
          expect(yield* seqs(nookId)).toHaveLength(1);
          expect(yield* stateOf(threadId)).toBe("published");

          yield* callNook(nookId, "addItem", { title: "Bread" }, { id: ownerId, through: "page" });

          const [request] = yield* calls(url);
          const { tools, messages } = request;
          const sent = JSON.stringify(messages);

          expect(tools).toEqual([
            "outputs__read",
            "outputs__grep",
            "workspace__read",
            "workspace__write",
            "workspace__edit",
            "skill__read",
            "history__query",
            "nook__check",
            "nook__look",
            "nook__publish",
            "nook__ask",
          ]);
          for (const given of [
            "A list of things to do.",
            "> Can you make me a list?",
            `Asked for in thread ${main}, message 12.`,
            "Things is new",
            "# making-nooks",
            "# designing-nooks",
            "For look.json, choose from these",
          ]) {
            expect(sent).toContain(given);
          }

          yield* setRules(url, [
            hearing(says("OK.")),
            saying("It's bigger now."),
            doing(
              calling("workspace__edit", {
                path: "notes.md",
                edits: [
                  { oldText: "A list of things to do.", newText: "A bigger list of things to do." },
                ],
              }),
              calling("workspace__write", {
                path: "page.css",
                content: "h1 { font-size: 3rem; }\n",
              }),
              publishing,
              looking,
              calling("nook__publish", { summary: "Made it bigger" }),
            ),
          ]);
          expect(yield* build(nookId, "Make it bigger.")).toBe(threadId);
          yield* buildIn(threadId).pipe(
            Effect.filterOrFail(
              Option.exists(({ baseVersion, told }) => baseVersion === 1 && told),
            ),
            soon,
          );
          const changed = yield* results(threadId);

          expect(changed).toContain(
            "The page has changed since you last looked. Use nook__look first.",
          );
          expect(yield* seqs(nookId)).toEqual(["2 Made it bigger, live", "1 Made it"]);

          const { rows } = yield* runQuery(
            main,
            "select threads.kind, title, who from threads join messages on thread_id = threads.id where kind = 'nook'",
          );

          expect(rows[0]).toEqual(["nook", "Things", "lumkin"]);
        }),
    ),
  );

  it.live("reads and writes only in its own draft, however the path is spelled", () =>
    withLumkin([], (url) =>
      Effect.gen(function* () {
        const data = yield* dataDirectory;
        const { nookId } = yield* newNook();
        const draft = yield* draftFolder(nookId);
        const outside = join(data, "outside");

        yield* Effect.promise(async () => {
          await mkdir(outside, { recursive: true });
          await writeFile(join(outside, "secret.key"), "a secret");
        });
        yield* setRules(url, [
          hearing(says("OK.")),
          saying("Done."),
          doing(
            ...[
              join(outside, "a"),
              "../data.db",
              "../draft-of-another/a",
              "linked/a",
              "linked/new/a",
              "page.css",
            ].map((path) => calling("workspace__write", { path, content: "x" })),
            ...[join(outside, "secret.key"), "linked/secret.key", "page.css"].map((path) =>
              calling("workspace__read", { path }),
            ),
          ),
        ]);
        const { wake } = yield* Wakeup;
        const threadId = yield* Effect.andThen(build(nookId), (id) =>
          Effect.promise(() => symlink(outside, join(draft, "linked"))).pipe(
            Effect.andThen(wake),
            Effect.as(id),
          ),
        );
        const shown = yield* results(threadId);

        expect(shown.map((each) => each.split(", ")[0])).toEqual([
          `${join(outside, "a")} is outside the draft of Things`,
          "../data.db is outside the draft of Things",
          "../draft-of-another/a is outside the draft of Things",
          "linked/a is outside the draft of Things",
          "linked/new/a is outside the draft of Things",
          "Wrote 1 bytes to page.css.",
          `${join(outside, "secret.key")} is outside the draft of Things`,
          "linked/secret.key is outside the draft of Things",
          "x",
        ]);
      }),
    ),
  );

  it.live("builds two at once", () =>
    withLumkin([saying("Ready."), doing(...writing(free), looking, publishing)], () =>
      Effect.gen(function* () {
        const one = yield* newNook("One");
        const two = yield* newNook("Two");
        const [first, second] = yield* Effect.all([build(one.nookId), build(two.nookId)]);

        yield* Effect.all([ended(first), ended(second)], { concurrency: 2 });
        expect([yield* stateOf(first), yield* stateOf(second)]).toEqual(["published", "published"]);
      }),
    ),
  );

  it.live("asks, and waits", () =>
    withLumkin([doing(calling("nook__ask", { question: "By aisle?" }))], (url) =>
      Effect.gen(function* () {
        const { nookId } = yield* newNook();
        const threadId = yield* build(nookId);

        yield* ended(threadId);
        expect(yield* stateOf(threadId)).toBe("asking");
        expect(yield* builderCalls(url)).toHaveLength(1);
        expect(yield* build(nookId, "Yes, by aisle.")).toBe(threadId);
      }),
    ),
  );

  it.live("looks in the owner's chats only for a nook nobody else has", () =>
    withLumkin(
      [saying("It's ready."), doing(calling("history__query", { sql: "select 1" }), publishing)],
      (url) =>
        Effect.gen(function* () {
          const control = yield* Control;
          const { nookId } = yield* newNook();
          const alone = yield* build(nookId);

          yield* ended(alone);
          yield* setRules(url, [hearing(says("OK.")), saying("Bigger."), doing(says("Bigger."))]);
          expect(yield* build(nookId, "Make it bigger.")).toBe(alone);
          yield* readEvents(alone).pipe(
            Effect.filterOrFail(
              (events) => events.filter(({ type }) => type === "turn-finished").length === 2,
            ),
            soon,
          );

          yield* control`insert into nook_groups ${control.insert({
            nook_id: nookId,
            provider: "telegram",
            external_id: "-100",
            level: "see",
            created_at: 0,
          })}`;
          const shared = yield* build(nookId, "Make it blue.");

          yield* ended(shared);
          expect(shared).not.toBe(alone);
          const { tools, messages } = yield* Effect.fromNullishOr(
            (yield* builderCalls(url)).at(-1),
          );
          const sent = JSON.stringify(messages);

          expect(tools).toContain("nook__ask");
          expect(tools).not.toContain("history__query");
          expect(sent).toContain("you can't look in anyone's chats");
          expect(sent).not.toContain("history__query");
          expect(sent).not.toContain("Asked for in thread");
        }),
    ),
  );

  it.live("moves to the other model once, with its draft, then gives up", () =>
    withLumkin(
      [
        {
          id: "checks",
          match: { model: "gpt-x" },
          reply: [calling("nook__check", { samples: false, calls: [] })],
        },
        { id: "stops", match: { model: "gpt-y" }, reply: [{ type: "text", text: "I can't." }] },
      ],
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const { nookId } = yield* newNook();
          const threadId = yield* sql.withTransaction(
            Effect.tap(
              build(nookId),
              (id) =>
                sql`update nook_builds set other_model = ${JSON.stringify({ provider: "openai_api", name: "gpt-y" })}
              where thread_id = ${id}`,
            ),
          );

          expect(yield* results(threadId)).toHaveLength(5);
          const builds = yield* buildsOf(nookId).pipe(
            Effect.filterOrFail((all) => all.at(-1)?.state === "failed"),
            soon,
          );

          expect(builds.map(({ model, state }) => `${model.name} ${state}`)).toEqual([
            "gpt-x moved",
            "gpt-y failed",
          ]);
          const [input] = yield* readEvents(builds[1]?.threadId ?? randomUUID());

          expect(input).toMatchObject({
            type: "input",
            data: {
              content: [{ type: "text", text: "A list of things to do." }],
              background: expect.stringContaining(`started in thread ${threadId} and not finished`),
            },
          });
        }),
    ),
  );

  it.live("starts from what's in use when another version was put back meanwhile", () =>
    withLumkin([saying("Ready."), doing(...writing(free), looking, publishing)], (url) =>
      Effect.gen(function* () {
        const { nookId, ownerId } = yield* newNook();

        yield* results(yield* build(nookId));
        const styled = (css: string, summary: string) => [
          calling("workspace__write", { path: "page.css", content: css }),
          looking,
          calling("nook__publish", { summary, nothing_to_note: true }),
        ];

        yield* setRules(url, [
          hearing(says("OK.")),
          saying("Ready."),
          doing(...styled("h1 { gap: 1px; }\n", "Closer")),
        ]);
        const second = yield* build(nookId, "Closer, please.");

        yield* ended(second);
        yield* goBackTo(nookId, ownerId, 1, { withData: false });
        const { files } = yield* readDraft(nookId);

        yield* setBase(second, { baseVersion: 2, lookedAt: pageOf(files) });
        yield* setState(second, "building");
        const { threadId } = yield* Effect.fromOption(yield* buildIn(second));
        const refused = yield* publish
          .run({ summary: "Closer", nothing_to_note: true }, { threadId, callId: "later" })
          .pipe(Effect.flip);

        expect(refused.message).toContain("they put another version in use while you worked");
        expect((yield* readDraft(nookId)).files["page.css"]).toBe(things["page.css"]);
        expect(yield* seqs(nookId)).toEqual(["2 Closer", "1 Made it, live"]);
        yield* publish.run(
          { summary: "Again", nothing_to_note: true },
          { threadId, callId: "last" },
        );
        expect(yield* seqs(nookId)).toEqual(["3 Again, live", "2 Closer", "1 Made it"]);
      }),
    ),
  );

  it.live("stops a build that goes nowhere", () =>
    withLumkin(
      [
        {
          id: "publishes",
          match: { textContains: "publish" },
          reply: [
            calling("nook__publish", { summary: "Made it" }),
            calling("nook__publish", { summary: "Made it again" }),
          ],
        },
        { id: "reads", match: {}, reply: [calling("workspace__read", { path: "page.tsx" })] },
      ],
      (url) =>
        Effect.gen(function* () {
          const one = yield* newNook("One");
          const two = yield* newNook("Two");
          const refused = yield* build(one.nookId, "Only publish.");
          const reading = yield* build(two.nookId, "Only read.");

          expect(yield* results(refused)).toHaveLength(10);
          expect(yield* results(reading)).toHaveLength(60);
          expect([yield* stateOf(refused), yield* stateOf(reading)]).toEqual(["failed", "failed"]);
          expect(yield* builderCalls(url)).toHaveLength(65);
        }),
    ),
  );
});
