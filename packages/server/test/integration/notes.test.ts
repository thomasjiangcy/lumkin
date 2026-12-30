import { randomUUID } from "node:crypto";

import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Schedule, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { nameGroup, moveGroup, threadFor } from "#external/threads.ts";
import { sourceOf } from "#notes/found.ts";
import { type NewNote, pinnedNotes, saveNote, searchNotes } from "#notes/notes.ts";
import { shortId } from "#notes/short-id.ts";
import { embedNotes } from "#notes/vectors.ts";
import { personFor } from "#people.ts";
import { guessTimeZone } from "#settings.ts";
import { startThread } from "#thread/threads.ts";
import { saveNoteTool, searchNotesTool } from "#tools/notes.ts";
import { toListeners } from "#updates.ts";
import { here, WithModel, WithoutModel } from "../embedding-model.ts";
import { main, NewDatabase, owner, side } from "./new-database.ts";
import { logged } from "./logged.ts";

const Services = Layer.merge(NewDatabase, toListeners);

const WithoutTheModel = WithoutModel.pipe(Layer.provideMerge(Services));

const WithTheModel = WithModel.pipe(Layer.provideMerge(Services));

const says = (threadId: string, authorId: string, more: object = {}) =>
  logged(threadId, "input", {
    queueId: randomUUID(),
    authorId,
    receivedAt: 0,
    content: [],
    ...more,
  });

const notes = Effect.fnUntraced(function* (threadId: string) {
  const byOwner = yield* says(threadId, owner);

  return {
    byOwner,
    save: (text: string, more: Partial<NewNote> = {}) =>
      saveNote(threadId, {
        text,
        mattersWhen: "planning.",
        messages: [byOwner],
        ...more,
      }),
    refusal: (more: Partial<NewNote>) =>
      Effect.map(
        Effect.flip(
          saveNote(threadId, {
            text: "Something else.",
            mattersWhen: "planning.",
            messages: [byOwner],
            ...more,
          }),
        ),
        (error) => (error._tag === "NotNoted" ? error.why : String(error)),
      ),
  };
});

const found = (threadId: string, query = "planning") =>
  Effect.map(searchNotes(threadId, query, 8), (all) => all.map(({ text }) => text).toSorted());

it.live("uses a note in the owner's own chats and the group it was said in, nowhere else", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { threadId: family } = yield* threadFor("telegram", "-100", "shared");
    const { threadId: dinner } = yield* threadFor("telegram", "-200", "shared");
    const inMain = yield* notes(main);
    const inFamily = yield* notes(family);

    yield* inMain.save("Daniel is planning a party for Mei.");
    yield* inFamily.save("The family is going to Osaka.");

    yield* moveGroup("telegram", "-100", "-100200");
    const scheduled = randomUUID();
    const run = yield* startThread();
    yield* sql`
      insert into automations
        (id, thread_id, name, instructions, trigger, enabled_at, created_at, changed_at)
      values (${scheduled}, ${family}, 'Now', 'Tell everyone.', '{"kind":"time","start":0}', 0, 0, 0)
    `;
    yield* sql`insert into automation_runs ${sql.insert({
      id: randomUUID(),
      automation_id: scheduled,
      thread_id: run,
      due_at: 0,
      created_at: 0,
    })}`;

    const both = ["Daniel is planning a party for Mei.", "The family is going to Osaka."];
    expect(yield* found(main)).toEqual(both);
    expect(yield* found(family)).toEqual(["The family is going to Osaka."]);
    expect(yield* found(run)).toEqual(["The family is going to Osaka."]);
    expect(yield* found(dinner)).toEqual([]);
  }).pipe(Effect.provide(WithoutTheModel)),
);

it.live("keeps an old note for the past when something changed, and drops one that was wrong", () =>
  Effect.gen(function* () {
    yield* guessTimeZone("Asia/Tokyo");
    const { save, refusal } = yield* notes(main);
    const bedok = yield* save("Mei lives in Bedok.");
    const bishan = yield* save("Mei lives in Bishan.", {
      from: "2026-12-01",
      replaces: { notes: [bedok], why: "changed" },
    });

    expect(yield* searchNotes(main, "Bedok", 8)).toMatchObject([
      { text: "Mei lives in Bedok.", until: "2026-12-01", ended: true },
    ]);
    expect(yield* refusal({ replaces: { notes: [bedok], why: "changed" } })).toBe(
      `Note ${bedok} has already been replaced.`,
    );

    const moving = yield* save("Mei lives in Yishun.", {
      from: "2999-02-01",
      replaces: { notes: [bishan], why: "changed" },
    });
    expect(yield* searchNotes(main, "Bishan", 8)).toMatchObject([
      { text: "Mei lives in Bishan.", until: "2999-02-01", ended: false },
    ]);

    yield* save("Mei is staying put.", { replaces: { notes: [moving], why: "wrong" } });
    expect(yield* found(main, "Yishun")).toEqual([]);
    expect(yield* refusal({ replaces: { notes: [moving], why: "wrong" } })).toBe(
      `There's no note ${moving}. Look it up with notes__search.`,
    );
  }).pipe(Effect.provide(WithoutTheModel)),
);

it.live(
  "drops a note once every message it came from is deleted, and what it replaced is back",
  () =>
    Effect.gen(function* () {
      const { save, byOwner } = yield* notes(main);
      const [first, second] = [randomUUID(), randomUUID()];
      const deletes = (queueId: string) => logged(main, "deleted", { queueId });
      const messages = [
        yield* says(main, owner, { queueId: first }),
        yield* says(main, owner, { queueId: second }),
      ];
      const bedok = yield* save("Mei lives in Bedok.");
      yield* save("Mei lives in Bishan.", { messages, replaces: { notes: [bedok], why: "wrong" } });
      yield* save("Mei likes Bishan.", { messages: [...messages, byOwner] });

      yield* deletes(first);
      expect(yield* found(main, "Mei")).toEqual(["Mei likes Bishan.", "Mei lives in Bishan."]);
      yield* deletes(second);
      expect(yield* found(main, "Mei")).toEqual(["Mei likes Bishan.", "Mei lives in Bedok."]);

      yield* save("Mei lives in Yishun.", { replaces: { notes: [bedok], why: "wrong" } });
      expect(yield* found(main, "Mei")).toEqual(["Mei likes Bishan.", "Mei lives in Yishun."]);
    }).pipe(Effect.provide(WithoutTheModel)),
);

it.live("lets only one of several at once replace a note, and saves nothing for the others", () =>
  Effect.gen(function* () {
    const { save } = yield* notes(main);
    const old = yield* save("Mei lives in Bedok.");
    const tries = ["Bishan", "Yishun", "Tampines", "Punggol"].map((place) =>
      Effect.exit(save(`Mei lives in ${place}.`, { replaces: { notes: [old], why: "changed" } })),
    );
    const ended = yield* Effect.all(tries, { concurrency: "unbounded" });

    expect(ended.filter(({ _tag }) => _tag === "Success")).toHaveLength(1);
    expect(yield* found(main, "Mei lives")).toHaveLength(2);
  }).pipe(Effect.provide(WithoutTheModel)),
);

it.live("says when a note with a last day is over", () =>
  Effect.gen(function* () {
    const { save } = yield* notes(main);
    yield* save("Mei is in Osaka.", { from: "2020-01-01", until: "2020-01-05" });
    yield* save("Mei is in Seoul.", { until: "2999-01-05" });

    expect(yield* searchNotes(main, "Osaka", 8)).toMatchObject([{ ended: true }]);
    expect(yield* searchNotes(main, "Seoul", 8)).toMatchObject([{ ended: false }]);
  }).pipe(Effect.provide(WithoutTheModel)),
);

it.live("says who said a note and when, and in the owner's own chats, which group knows it", () =>
  Effect.gen(function* () {
    const { id, threadId: family } = yield* threadFor("telegram", "-100", "shared");
    const { threadId: unnamed } = yield* threadFor("telegram", "-200", "shared");
    yield* nameGroup(id, "Old");
    yield* nameGroup(id, "The Lims");
    const ana = yield* personFor("telegram", "9", "Ana");
    const byAna = yield* says(family, ana, {
      authorName: "Ana",
      receivedAt: Date.UTC(2026, 11, 26),
    });
    const inFamily = yield* notes(family);
    yield* (yield* notes(main)).save("Camp is on the 7th.");
    yield* inFamily.save("Ana says camp is on the 14th.", { messages: [byAna] });
    yield* inFamily.save("Camp needs boots.", { messages: [inFamily.byOwner, byAna] });
    yield* (yield* notes(unnamed)).save("Camp is far.");

    const sources = (threadId: string) =>
      Effect.map(searchNotes(threadId, "camp", 8), (all) =>
        all.map((note) => `${note.text} (${sourceOf(note)})`).toSorted(),
      );
    expect(yield* sources(main)).toEqual([
      'Ana says camp is on the 14th. ("Ana", 2026-12-26, group "The Lims")',
      "Camp is far. (the owner, 1970-01-01, a group)",
      "Camp is on the 7th. (the owner, 1970-01-01, private)",
      'Camp needs boots. ("Ana", the owner, 2026-12-26, group "The Lims")',
    ]);
    expect(yield* sources(family)).toEqual([
      'Ana says camp is on the 14th. ("Ana", 2026-12-26)',
      'Camp needs boots. ("Ana", the owner, 2026-12-26)',
    ]);
  }).pipe(Effect.provide(WithoutTheModel)),
);

it.live("lets nobody else in a group replace what the owner said", () =>
  Effect.gen(function* () {
    const { threadId: family } = yield* threadFor("telegram", "-100", "shared");
    const ana = yield* personFor("telegram", "9", "Ana");
    const { save, refusal } = yield* notes(family);
    const byAna = yield* says(family, ana);
    const owners = yield* save("Mei eats prawns.");
    const anas = yield* save("Ana says Mei hates prawns.", { messages: [byAna] });

    expect(yield* refusal({ messages: [byAna], replaces: { notes: [owners], why: "wrong" } })).toBe(
      `Note ${owners} is something the owner said, so only they can change it. Save what this person said as a note of its own, saying who said it.`,
    );
    yield* save("Ana says Mei is fine with prawns.", {
      messages: [byAna],
      replaces: { notes: [anas], why: "wrong" },
    });
    yield* save("Mei avoids prawns.", { replaces: { notes: [owners], why: "changed" } });
  }).pipe(Effect.provide(WithoutTheModel)),
);

it.live("keeps a private change out of the group, along with what it replaced", () =>
  Effect.gen(function* () {
    const { threadId: family } = yield* threadFor("telegram", "-100", "shared");
    const inMain = yield* notes(main);
    const inFamily = yield* notes(family);
    const secret = yield* inMain.save("Mei is leaving her job.");
    const job = yield* inFamily.save("Mei works at the library.");

    expect(yield* inFamily.refusal({ replaces: { notes: [secret], why: "wrong" } })).toBe(
      `There's no note ${secret}. Look it up with notes__search.`,
    );
    expect(yield* inMain.refusal({ replaces: { notes: [job], why: "joined" } })).toBe(
      `Note ${job} is also used in a group that wouldn't see the new one. Save only what's new, as a note of its own.`,
    );
    yield* inMain.save("Mei works at the museum.", { replaces: { notes: [job], why: "changed" } });

    expect(yield* found(family)).toEqual([]);
    expect(yield* found(main)).toEqual([
      "Mei is leaving her job.",
      "Mei works at the library.",
      "Mei works at the museum.",
    ]);
  }).pipe(Effect.provide(WithoutTheModel)),
);

it.live("saves only what a person said in the thread", () =>
  Effect.gen(function* () {
    const { refusal } = yield* notes(main);
    const why = "Give the ids of messages people sent in this thread, from their message tags.";
    const elsewhere = yield* says(side, owner);
    const scheduled = yield* says(main, owner, { automationId: randomUUID() });
    const lumkins = yield* logged(main, "turn-finished", { reason: "done" });

    for (const messages of [[elsewhere], [scheduled], [lumkins], [99_999]]) {
      expect(yield* refusal({ messages })).toBe(why);
    }
    expect(yield* found(main)).toEqual([]);
  }).pipe(Effect.provide(WithoutTheModel)),
);

it.live("never changes or loses a note, or takes one that's too long", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { save } = yield* notes(main);
    yield* save("Mei likes jam.");

    yield* Effect.flip(sql`update notes set text = 'No'`);
    yield* Effect.flip(sql`delete from notes`);
    yield* Effect.flip(sql`insert or replace into notes select id, 'No', null, null, 0 from notes`);
    expect(yield* Effect.flip(save("x".repeat(301)))).toMatchObject({ _tag: "SqlError" });
    expect(yield* found(main)).toEqual(["Mei likes jam."]);
  }).pipe(Effect.provide(WithoutTheModel)),
);

it.live("saves and finds through the tools, and says why it can't", () =>
  Effect.gen(function* () {
    const { byOwner } = yield* notes(main);
    const context = { threadId: main, callId: "call" };
    const note = {
      text: "Mei is in Osaka.",
      matters_when: "planning.",
      messages: [byOwner],
    };
    const [saved] = yield* saveNoteTool.run({ ...note, true_until: "2020-01-05" }, context);
    const id = saved?.type === "text" ? /note (\S+)\./u.exec(saved.text)?.[1] : undefined;

    expect(yield* searchNotesTool.run({ query: "Osaka" }, context)).toEqual([
      {
        type: "text",
        text: `- (until 2020-01-05) Mei is in Osaka. [${id}] (the owner, 1970-01-01, private)`,
      },
    ]);
    expect(yield* searchNotesTool.run({ query: "Osaka" }, { ...context, threadId: side })).toEqual([
      { type: "text", text: "No notes." },
    ]);
    expect(
      yield* Effect.flip(saveNoteTool.run({ ...note, messages: [99_999] }, context)),
    ).toMatchObject({ _tag: "ToolFailed" });

    expect(id).toHaveLength(8);
    const back = {
      ...note,
      text: "Mei is home.",
      replaces: { notes: [id ?? ""], why: "changed" as const },
    };
    const sql = yield* SqlClient.SqlClient;
    const twin = `${id}-0000-4000-8000-000000000000`;
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* sql`insert into notes (id, text, created_at) values (${twin}, 'Twin.', 0)`;
          expect(yield* Effect.flip(saveNoteTool.run(back, context))).toMatchObject({
            message: `More than one note has the id ${id}, so it can't be replaced. Save this as a note of its own.`,
          });
          return yield* Effect.fail("undo");
        }),
      )
      .pipe(Effect.flip);
    yield* saveNoteTool.run(back, context);
    expect(yield* Effect.flip(saveNoteTool.run(back, context))).toMatchObject({
      message: `Note ${id} has already been replaced.`,
    });

    const takes = Schema.is(saveNoteTool.parameters);
    expect(takes({ ...note, true_from: "2026-02-28" })).toBe(true);
    expect(takes({ ...note, replaces: { notes: ["4"], why: "wrong" } })).toBe(false);
    expect(takes({ ...note, true_from: "2026-02-30" })).toBe(false);
    expect(takes({ ...note, true_from: "2026-03-01", true_until: "2026-02-28" })).toBe(false);
  }).pipe(Effect.provide(WithoutTheModel)),
);

describe("with the embedding model", () => {
  it.live.skipIf(!here)("finds a note by what it means, even one saved before the model ran", () =>
    Effect.gen(function* () {
      const { save } = yield* notes(main);
      yield* save("Mei is allergic to prawns and other shellfish.", {
        mattersWhen: "choosing food for Mei.",
      });
      yield* save("The car's insurance renews in March.", {
        mattersWhen: "talking about the car.",
      });
      yield* embedNotes().pipe(Effect.retry(Schedule.spaced("50 millis")));

      expect(yield* searchNotes(main, "Where should we go for dinner tonight?", 1)).toMatchObject([
        { text: "Mei is allergic to prawns and other shellfish." },
      ]);
      expect(yield* searchNotes(main, "Is our vehicle covered?", 1)).toMatchObject([
        { text: "The car's insurance renews in March." },
      ]);
    }).pipe(Effect.provide(WithTheModel)),
  );
});

it.live("pins what replaces a pinned note, unless told not to", () =>
  Effect.gen(function* () {
    const { save } = yield* notes(main);
    const pinned = Effect.map(pinnedNotes(main), (all) => all.map(({ text }) => text));
    const first = yield* save("Mei can't eat raw fish.", { pinned: true });
    yield* save("Mei likes tea.");
    expect(yield* pinned).toEqual(["Mei can't eat raw fish."]);

    const second = yield* save("Mei can't eat raw fish or liver.", {
      replaces: { notes: [shortId(first)], why: "joined" },
    });
    expect(yield* pinned).toEqual(["Mei can't eat raw fish or liver."]);

    yield* save("Mei can eat everything again.", {
      replaces: { notes: [shortId(second)], why: "changed" },
      pinned: false,
    });
    expect(yield* pinned).toEqual([]);
  }).pipe(Effect.provide(WithoutTheModel)),
);

it.live("pins at most 20 notes, and can still replace one of them", () =>
  Effect.gen(function* () {
    const { save, refusal } = yield* notes(main);
    const [first = ""] = yield* Effect.forEach(Array.from({ length: 20 }), (_, index) =>
      save(`Rule ${index}.`, { pinned: true }),
    );

    expect(yield* refusal({ pinned: true })).toContain("20 notes are pinned already");
    expect(yield* found(main, "else")).toEqual([]);
    yield* save("Rule 0 again.", { replaces: { notes: [first], why: "changed" } });
    expect(yield* pinnedNotes(main)).toHaveLength(20);
  }).pipe(Effect.provide(WithoutTheModel)),
);
