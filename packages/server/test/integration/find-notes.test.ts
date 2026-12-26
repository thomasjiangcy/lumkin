import { randomUUID } from "node:crypto";

import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Schedule, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { dataDirectory } from "#data-directory.ts";
import { Database } from "#database/database.ts";
import { Embedding } from "#embedding/embedding.ts";
import { threadFor } from "#external/threads.ts";
import * as LocalFiles from "#files/local.ts";
import { type NewNote, saveNote } from "#notes/notes.ts";
import { shortId } from "#notes/short-id.ts";
import { embedNotes } from "#notes/vectors.ts";
import { afterEachInPrivate, notesNote, pinnedNote } from "#prompt/texts.ts";
import { claimThread, releaseClaim } from "#thread/claims.ts";
import { type Event, readEvents } from "#thread/events.ts";
import { LoadedFiles } from "#thread/loaded-files.ts";
import { addInput } from "#thread/queue.ts";
import { step } from "#thread/step.ts";
import { Summaries } from "#thread/summaries.ts";
import { readThread } from "#thread/threads.ts";
import { runIteration } from "#thread/worker.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { searchNotesTool } from "#tools/notes.ts";
import { ToolRegistry } from "#tools/registry.ts";
import { toListeners } from "#updates.ts";
import { here, linkedIn, NotDownloaded, WithoutModel } from "../embedding-model.ts";
import { calls, emulatedModel, startEmulator } from "./emulator.ts";
import { inNewDataDirectory, main, NewWorkspace, owner, side } from "./new-database.ts";

const Services = Layer.mergeAll(
  inNewDataDirectory(Layer.mergeAll(Database, LocalOutputs.layer, LocalFiles.layer)),
  toListeners,
  Summaries.layerMemory,
  LoadedFiles.layerMemory,
  NewWorkspace,
);

const WithoutTheModel = WithoutModel.pipe(Layer.provideMerge(Services));

const WithTheModel = Layer.unwrap(
  Effect.gen(function* () {
    yield* linkedIn(yield* dataDirectory);

    return Embedding.layerRetrying("200 millis").pipe(Layer.provide(NotDownloaded));
  }),
).pipe(Layer.provideMerge(Services));

const logged = Effect.fnUntraced(function* (threadId: string, type: string, data: object) {
  const sql = yield* SqlClient.SqlClient;
  const [event] = yield* sql<{ readonly seq: number }>`
    insert into events (id, thread_id, type, data, created_at)
    values (${randomUUID()}, ${threadId}, ${type}, ${JSON.stringify(data)}, 0) returning seq
  `;

  return event?.seq ?? 0;
});

const said = Effect.fnUntraced(function* (threadId: string) {
  const data = { queueId: randomUUID(), authorId: owner, receivedAt: 0, content: [] };
  const seq = yield* logged(threadId, "input", data);
  yield* logged(threadId, "turn-finished", { reason: "done" });

  return seq;
});

const save = Effect.fnUntraced(function* (text: string, more: Partial<NewNote> = {}) {
  return yield* saveNote(side, {
    text,
    mattersWhen: "planning.",
    messages: [yield* said(side)],
    ...more,
  });
});

const Asked = Schema.Array(
  Schema.Struct({
    messages: Schema.Array(
      Schema.Struct({
        parts: Schema.Array(Schema.Struct({ text: Schema.optionalKey(Schema.String) })),
      }),
    ),
  }),
);

const notesIn = (texts: ReadonlyArray<string>) =>
  texts.flatMap((text) =>
    text.startsWith("<notes>") ? [text.split("\n").slice(2, -1).join("\n")] : [],
  );

const conversation = Effect.gen(function* () {
  const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Sure." }] }]);

  const says = (words: string, threadId = main) =>
    Effect.gen(function* () {
      yield* addInput({
        threadId,
        data: { authorId: owner, content: [{ type: "text", text: words }] },
      });
      const claim = Option.getOrThrow(yield* claimThread());

      yield* runIteration(claim, step);
      yield* releaseClaim(claim);

      const asked = yield* Effect.flatMap(calls(url), Schema.decodeUnknownEffect(Asked));

      return (asked.at(-1)?.messages ?? []).flatMap(({ parts }) =>
        parts.flatMap(({ text }) => text ?? []),
      );
    }).pipe(Effect.provideService(ToolRegistry, []), Effect.provide(emulatedModel(url)));

  return {
    says,
    notesAfter: (words: string, threadId = main) => Effect.map(says(words, threadId), notesIn),
  };
});

const compacted = Effect.gen(function* () {
  yield* logged(main, "compacted", {
    upTo: (yield* readEvents(main)).at(-1)?.seq,
    summary: "They said hello.",
    provider: "test",
    model: "test",
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  });
});

const isSearch = (event: Event) => event.type === "notes-found";

const searches = (threadId: string) =>
  Effect.map(readEvents(threadId), (events) => events.filter(isSearch));

const own = "the owner, 1970-01-01, a group";

it.live("puts what it knows right after the message, and only once", () =>
  Effect.gen(function* () {
    const { says, notesAfter } = yield* conversation;
    const prawns = yield* save("Mei can't eat <prawns>.");
    yield* save("Mei was in Osaka.", { until: "2020-01-05" });

    const sent = yield* says("What can Mei eat?");
    const line = `- Mei can't eat &lt;prawns>. [${shortId(prawns)}] (${own})`;
    expect(sent.at(-1)).toBe(`<notes>\n${notesNote} ${afterEachInPrivate}\n${line}\n</notes>`);
    expect(sent.at(-2)).toContain("What can Mei eat?");

    const again = yield* says("What else can Mei eat?");
    expect(again.slice(0, sent.length)).toEqual(sent);
    expect(notesIn(again)).toEqual([line]);

    const train = yield* save("The train to Mei leaves at 7.");
    expect(yield* notesAfter("When's the train?")).toEqual([
      line,
      `- The train to Mei leaves at 7. [${shortId(train)}] (${own})`,
    ]);
    expect(yield* searches(main)).toMatchObject([
      { data: { added: [{ id: prawns }], search: { by: "words" } } },
      { data: { added: [], search: { by: "words" } } },
      { data: { added: [{ id: train }], search: { by: "words" } } },
    ]);
    expect((yield* readThread(main)).events.map(({ type }) => type)).not.toContain("notes-found");
  }).pipe(Effect.scoped, Effect.provide(WithoutTheModel)),
);

it.live("adds the 10 closest notes at most", () =>
  Effect.gen(function* () {
    const { notesAfter } = yield* conversation;
    yield* Effect.forEach(Array.from({ length: 12 }).keys(), (day) =>
      save(`Mei has a meeting on day ${day}.`),
    );

    const [added] = yield* notesAfter("When are Mei's meetings?");
    expect(added?.split("\n")).toHaveLength(10);
  }).pipe(Effect.scoped, Effect.provide(WithoutTheModel)),
);

it.live("brings a note back once compaction has cleared it", () =>
  Effect.gen(function* () {
    const { notesAfter } = yield* conversation;
    const prawns = yield* save("Mei can't eat prawns.");
    yield* notesAfter("What can Mei eat?");
    yield* notesAfter("Hello.");

    yield* compacted;

    expect(yield* notesAfter("What can Mei eat?")).toEqual([
      `- Mei can't eat prawns. [${shortId(prawns)}] (${own})`,
    ]);
  }).pipe(Effect.scoped, Effect.provide(WithoutTheModel)),
);

it.live("says what changed about a note it already gave, whatever the message is about", () =>
  Effect.gen(function* () {
    const { notesAfter } = yield* conversation;
    const bedok = yield* save("Mei lives in Bedok.");
    const [first] = yield* notesAfter("Where does Mei live?");
    const bishan = yield* save("Mei lives in Bishan.", {
      replaces: { notes: [bedok], why: "changed" },
    });
    const yishun = yield* save("Mei lives in Yishun.", {
      replaces: { notes: [bishan], why: "wrong" },
    });

    const update = `- Mei lives in Yishun. [${shortId(yishun)}] (${own}), instead of [${shortId(bedok)}]`;
    expect(yield* notesAfter("Thanks!")).toEqual([first, update]);
    expect(yield* notesAfter("Where does Mei live again?")).toEqual([first, update]);
  }).pipe(Effect.scoped, Effect.provide(WithoutTheModel)),
);

it.live("leaves out what was said in the thread itself", () =>
  Effect.gen(function* () {
    const { notesAfter } = yield* conversation;
    yield* notesAfter("Mei lives in Bedok.");
    const message = (yield* readEvents(main)).find(({ type }) => type === "input");
    yield* saveNote(main, {
      text: "Mei lives in Bedok.",
      mattersWhen: "planning.",
      messages: [message?.seq ?? 0],
    });

    expect(yield* notesAfter("Where does Mei live?")).toEqual([]);
    expect(yield* searches(main)).toMatchObject([
      { data: { added: [], search: { closest: [{}] } } },
    ]);
  }).pipe(Effect.scoped, Effect.provide(WithoutTheModel)),
);

it.live("leaves out what a search in the thread already showed", () =>
  Effect.gen(function* () {
    const { notesAfter } = yield* conversation;
    yield* notesAfter("Hello.");
    yield* save("Mei can't eat prawns.");
    const content = yield* searchNotesTool.run(
      { query: "prawns" },
      { threadId: main, callId: "call" },
    );
    yield* logged(main, "tool-finished", { toolCallId: "call", content, isError: false });
    yield* logged(main, "turn-finished", { reason: "done" });

    expect(yield* notesAfter("What can Mei eat?")).toEqual([]);
    expect(yield* searches(main)).toMatchObject([{ data: { added: [] } }]);
  }).pipe(Effect.scoped, Effect.provide(WithoutTheModel)),
);

it.live("gives a group only what the group may use", () =>
  Effect.gen(function* () {
    const { notesAfter } = yield* conversation;
    const { threadId: family } = yield* threadFor("telegram", "-100", "shared");
    yield* save("Mei is planning a surprise party.");
    const osaka = yield* saveNote(family, {
      text: "The family is planning a trip.",
      mattersWhen: "planning.",
      messages: [yield* said(family)],
    });

    yield* notesAfter("What are we planning?", family);
    expect((yield* searches(family)).at(-1)).toMatchObject({
      data: { search: { closest: [{ id: osaka }] } },
    });
  }).pipe(Effect.scoped, Effect.provide(WithoutTheModel)),
);

it.live("starts a thread with the pinned notes, and only changes them after compaction", () =>
  Effect.gen(function* () {
    const { says, notesAfter } = yield* conversation;
    const prawns = yield* save("Mei can't eat prawns.", { pinned: true });
    yield* save("Mei was on a diet.", { pinned: true, until: "2020-01-05" });
    const atStart = `- Mei can't eat prawns. [${shortId(prawns)}] (${own})`;

    const first = yield* says("Hello.");
    expect(first[1]).toBe(`<notes>\n${pinnedNote} ${afterEachInPrivate}\n${atStart}\n</notes>`);
    expect(first[2]).toContain("Hello.");

    const short = yield* save("Daniel wants short replies.", { pinned: true });
    const crab = yield* save("Mei can eat prawns, but not crab.", {
      replaces: { notes: [prawns], why: "changed" },
    });
    const changes = [
      `- Mei can eat prawns, but not crab. [${shortId(crab)}] (${own}), instead of [${shortId(prawns)}]`,
      `- Daniel wants short replies. [${shortId(short)}] (${own})`,
    ].join("\n");
    const second = yield* says("Thanks!");
    expect(second.slice(0, first.length)).toEqual(first);
    expect(notesIn(second)).toEqual([atStart, changes]);
    expect(yield* notesAfter("What can Mei eat?")).toEqual([atStart, changes]);

    yield* compacted;
    const fresh = yield* says("Hello again.");
    expect(fresh[1]).toContain("They said hello.");
    expect(fresh[2]).toContain(pinnedNote);
    expect(notesIn(fresh)).toHaveLength(1);
    expect(notesIn(fresh)[0]?.split("\n").toSorted()).toEqual(
      [
        `- Mei can eat prawns, but not crab. [${shortId(crab)}] (${own})`,
        `- Daniel wants short replies. [${shortId(short)}] (${own})`,
      ].toSorted(),
    );
    expect((yield* readThread(main)).events.map(({ type }) => type)).not.toContain("pinned-notes");
  }).pipe(Effect.scoped, Effect.provide(WithoutTheModel)),
);

it.live("adds the first pinned note beside the next message when a thread is under way", () =>
  Effect.gen(function* () {
    const { says } = yield* conversation;
    const before = yield* says("Hello.");
    const prawns = yield* save("Mei can't eat prawns.", { pinned: true });

    const after = yield* says("Thanks!");
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.at(-1)).toBe(
      `<notes>\n${notesNote} ${afterEachInPrivate}\n- Mei can't eat prawns. [${shortId(prawns)}] (${own})\n</notes>`,
    );
  }).pipe(Effect.scoped, Effect.provide(WithoutTheModel)),
);

it.live("starts a group with only the pinned notes the group may use", () =>
  Effect.gen(function* () {
    const { says } = yield* conversation;
    const { threadId: family } = yield* threadFor("telegram", "-100", "shared");
    yield* save("Daniel has a heart condition.", { pinned: true });
    const nuts = yield* saveNote(family, {
      text: "Mei is allergic to nuts.",
      mattersWhen: "planning.",
      messages: [yield* said(family)],
      pinned: true,
    });

    expect(notesIn(yield* says("Hello.", family))).toEqual([
      `- Mei is allergic to nuts. [${shortId(nuts)}] (the owner, 1970-01-01)`,
    ]);
  }).pipe(Effect.scoped, Effect.provide(WithoutTheModel)),
);

describe("with the embedding model", () => {
  it.live.skipIf(!here)("adds nothing when nothing is close, and records how close they were", () =>
    Effect.gen(function* () {
      const { notesAfter } = yield* conversation;
      const prawns = yield* save("Mei is allergic to prawns and other shellfish.", {
        mattersWhen: "choosing food for Mei.",
      });
      yield* embedNotes().pipe(Effect.retry(Schedule.spaced("50 millis")));

      expect(yield* notesAfter("Rename the log file to old.txt")).toEqual([]);
      expect(yield* notesAfter("What should I cook for Mei tonight?")).toEqual([
        `- Mei is allergic to prawns and other shellfish. [${shortId(prawns)}] (${own})`,
      ]);

      const closest = [{ id: prawns, score: expect.any(Number) }];
      expect(yield* searches(main)).toMatchObject([
        { data: { added: [], search: { by: "meaning", closest } } },
        { data: { added: [{ id: prawns }], search: { by: "meaning", closest } } },
      ]);
    }).pipe(Effect.scoped, Effect.provide(WithTheModel)),
  );
});
