import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";

import { nookFolder } from "#nooks/databases.ts";
import { deleteNook, nooksOf } from "#nooks/nooks.ts";
import { dataBackThen, goBackTo, publishNook, tryNook } from "#nooks/publishing.ts";
import { Publishing, restyled, seqs, startThings, withColumn } from "./publishing-things.ts";
import { things } from "./sample-nook.ts";

it.live("publishes a nook, then a change that keeps what's in it", () =>
  Effect.gen(function* () {
    const { id, ownerId, first, call } = yield* startThings;

    yield* call("addItem", { title: "Milk" });
    const second = yield* publishNook(id, ownerId, {
      files: withColumn(things, "place"),
      basedOn: first,
      summary: "Added places",
      threadId: null,
    });

    expect(yield* call("items", { done: false })).toMatchObject([{ title: "Milk", place: null }]);
    expect(yield* seqs(id)).toEqual([`${second} Added places, live`, `${first} Made it`]);
    expect((yield* nooksOf(ownerId))[0]?.changedAt).toBeGreaterThan(0);
  }).pipe(Effect.provide(Publishing)),
);

it.live("goes back with what's been added since, or to the data from then", () =>
  Effect.gen(function* () {
    const { id, ownerId, first, call } = yield* startThings;
    const titles = Effect.map(call("items", { done: false }), (items) =>
      items.map(({ title }: { title: string }) => title),
    );

    yield* call("addItem", { title: "Milk" });
    const second = yield* publishNook(id, ownerId, {
      files: withColumn(things, "place"),
      basedOn: first,
      summary: "Added places",
      threadId: null,
    });
    yield* call("addItem", { title: "Bread" });

    yield* goBackTo(id, ownerId, first, { withData: false });
    expect(yield* titles).toEqual(["Milk", "Bread"]);
    expect(yield* call("items", { done: false })).not.toMatchObject([{ place: null }, {}]);
    yield* call("addItem", { title: "Eggs" });
    yield* call("setDone", { id: 1, done: true });

    expect(Option.getOrThrow(yield* dataBackThen(id, ownerId, first))).toMatchObject({
      tables: [{ table: "items", added: 2, changed: 1, removed: 0 }],
    });
    yield* call("setDone", { id: 1, done: false });
    yield* goBackTo(id, ownerId, second, { withData: false });
    yield* goBackTo(id, ownerId, first, { withData: true });
    expect(yield* titles).toEqual(["Milk"]);

    yield* goBackTo(id, ownerId, second, { withData: true });
    expect(yield* titles).toEqual(["Milk", "Bread", "Eggs"]);
    expect(yield* Effect.flip(goBackTo(id, ownerId, second, { withData: true }))).toMatchObject({
      why: "It's already on that version.",
    });
    expect(yield* Effect.flip(goBackTo(id, ownerId, 99, { withData: false }))).toMatchObject({
      why: "There's no such version.",
    });
  }).pipe(Effect.provide(Publishing)),
);

it.live("can take another way after going back, without mixing up the tables", () =>
  Effect.gen(function* () {
    const { id, ownerId, first, call } = yield* startThings;
    const publish = (files: Record<string, string>, basedOn: number) =>
      publishNook(id, ownerId, { files, basedOn, summary: "Changed", threadId: null });

    const second = yield* publish(withColumn(things, "place"), first);
    yield* goBackTo(id, ownerId, first, { withData: false });
    expect(yield* Effect.flip(publish(withColumn(things, "shop"), first))).toMatchObject({
      problems: [expect.stringContaining("alter table items add column place text;")],
    });

    yield* goBackTo(id, ownerId, second, { withData: false });
    yield* goBackTo(id, ownerId, first, { withData: true });
    const third = yield* publish(withColumn(things, "shop"), first);
    yield* call("addItem", { title: "Milk" });
    expect(yield* call("items", { done: false })).toMatchObject([{ title: "Milk", shop: null }]);

    expect(yield* Effect.flip(goBackTo(id, ownerId, second, { withData: false }))).toMatchObject({
      why: "That version only works with its own data. Go back with the data too.",
    });
    yield* goBackTo(id, ownerId, second, { withData: true });
    expect(yield* call("items", { done: false })).toEqual([]);
    yield* goBackTo(id, ownerId, third, { withData: true });
    expect(yield* call("items", { done: false })).toMatchObject([{ title: "Milk", shop: null }]);
  }).pipe(Effect.provide(Publishing)),
);

it.live("moves on again to a version whose tables the data doesn't have yet", () =>
  Effect.gen(function* () {
    const { id, ownerId, first, call } = yield* startThings;
    const second = yield* publishNook(id, ownerId, {
      files: withColumn(things, "place"),
      basedOn: first,
      summary: "Added places",
      threadId: null,
    });

    yield* goBackTo(id, ownerId, first, { withData: true });
    yield* call("addItem", { title: "Milk" });
    yield* goBackTo(id, ownerId, second, { withData: false });
    expect(yield* call("items", { done: false })).toMatchObject([{ title: "Milk", place: null }]);
  }).pipe(Effect.provide(Publishing)),
);

it.live("publishes nothing that's broken, out of date or without notes", () =>
  Effect.gen(function* () {
    const { id, ownerId, first, call } = yield* startThings;
    const refusal = (
      files: Record<string, string>,
      { basedOn = first, nothingToAdd = false } = {},
    ) =>
      publishNook(id, ownerId, {
        files,
        basedOn,
        nothingToAdd,
        summary: "Changed",
        threadId: null,
      }).pipe(
        Effect.flip,
        Effect.map((error) => ("problems" in error ? error.problems.join("\n") : error.message)),
      );
    const { "notes.md": _, ...withoutNotes } = things;
    const changed = withColumn(things, "place");

    expect(yield* refusal(withoutNotes)).toContain("notes.md is missing");
    expect(yield* refusal({ ...things, "notes.md": "x".repeat(4001) })).toContain("Shorten");
    expect(yield* refusal(things)).toContain("notes.md is as it was");
    expect(yield* refusal(changed, { basedOn: 9 })).toContain("published another version");
    expect(yield* refusal({ ...changed, "page.css": ".x { color: #bbb; }" })).toContain("#bbb");
    expect(yield* refusal({ ...changed, "migrations/0002.sql": "drop table items;" })).toContain(
      "only add",
    );
    expect(yield* seqs(id)).toEqual([`${first} Made it, live`]);
    expect(yield* call("items", { done: false })).toEqual([]);

    yield* publishNook(id, ownerId, {
      files: things,
      basedOn: first,
      nothingToAdd: true,
      summary: "Tidied",
      threadId: null,
    });
  }).pipe(Effect.provide(Publishing)),
);

it.live("only lets one of two changes made at once through", () =>
  Effect.gen(function* () {
    const { id, ownerId, first, call } = yield* startThings;
    const outcomes = yield* Effect.forEach(
      ["1rem", "2rem"],
      (gap) =>
        Effect.exit(
          publishNook(id, ownerId, {
            files: { ...things, "page.css": `.rows { margin-top: ${gap}; }\n` },
            basedOn: first,
            nothingToAdd: true,
            summary: gap,
            threadId: null,
          }),
        ),
      { concurrency: "unbounded" },
    );

    expect(outcomes.map(({ _tag }) => _tag).toSorted()).toEqual(["Failure", "Success"]);
    expect(yield* seqs(id)).toHaveLength(2);
    expect(yield* call("items", { done: false })).toEqual([]);
  }).pipe(Effect.provide(Publishing)),
);

it.live("tries a change on a copy, so its data stays as it was", () =>
  Effect.gen(function* () {
    const { id, ownerId, call } = yield* startThings;

    yield* call("addItem", { title: "Milk" });
    const { problems, results } = yield* tryNook(id, ownerId, {
      files: withColumn(things, "place"),
      calls: [
        { name: "addItem", input: { title: "Bread" } },
        { name: "items", input: { done: false } },
      ],
    });

    expect(problems).toEqual([]);
    expect(results[1]).toMatchObject({ returned: [{ title: "Milk" }, { title: "Bread" }] });
    expect(yield* call("items", { done: false })).toHaveLength(1);
  }).pipe(Effect.provide(Publishing)),
);

it.live("keeps the ten newest copies of its data", () =>
  Effect.gen(function* () {
    const { id, ownerId, first } = yield* startThings;
    const folder = yield* nookFolder(id);
    let basedOn = first;

    for (const _ of Array.from({ length: 12 })) {
      basedOn = yield* publishNook(id, ownerId, {
        files: things,
        basedOn,
        nothingToAdd: true,
        summary: "Again",
        threadId: null,
      });
    }
    const copies = readdirSync(join(folder, "data-backups"));

    expect(copies).toHaveLength(10);
    expect(copies.some((name) => name.endsWith(`-v${first}.db`))).toBe(false);
    expect(copies.some((name) => name.endsWith(`-v${basedOn - 1}.db`))).toBe(true);
    expect(Option.isNone(yield* dataBackThen(id, ownerId, first))).toBe(true);
    expect(yield* Effect.flip(goBackTo(id, ownerId, first, { withData: true }))).toMatchObject({
      why: "There's no copy of its data from then.",
    });
  }).pipe(Effect.provide(Publishing)),
);

it.live("keeps a nook to its owner, and does nothing to one that's gone", () =>
  Effect.gen(function* () {
    const { id, ownerId, first } = yield* startThings;
    const refused = (nookId: string, callerId: string) =>
      Effect.all([
        Effect.flip(tryNook(nookId, callerId, { files: things })),
        Effect.flip(publishNook(nookId, callerId, restyled(first))),
        Effect.flip(dataBackThen(nookId, callerId, first)),
        Effect.flip(goBackTo(nookId, callerId, first, { withData: true })),
      ]).pipe(Effect.map((errors) => new Set(errors.map(({ _tag }) => _tag))));
    const nowhere = "00000000-0000-4000-8000-000000000009";
    const gone = new Set(["NoSuchNook"]);

    expect(yield* refused(id, nowhere)).toEqual(gone);
    expect(yield* refused(nowhere, ownerId)).toEqual(gone);
    expect(existsSync(yield* nookFolder(nowhere))).toBe(false);
    yield* deleteNook(id);
    expect(yield* refused(id, ownerId)).toEqual(gone);
  }).pipe(Effect.provide(Publishing)),
);
