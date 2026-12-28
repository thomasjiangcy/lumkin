import { expect, it } from "@effect/vitest";
import { Duration, Effect, Layer } from "effect";

import { NookProcesses } from "#nooks/processes.ts";
import { asking, fiveNooks } from "./misbehaving.ts";

const Processes = NookProcesses.layer.pipe(Layer.provideMerge(fiveNooks));

it.live("reads and writes, and tells a function who is asking and what day it is", () =>
  Effect.gen(function* () {
    const ask = yield* asking;

    expect(yield* ask("items")).toEqual([]);
    expect(yield* ask("add", { title: "Milk" })).toEqual({ changes: 1, lastId: 1 });
    expect(yield* ask("items")).toEqual([
      { id: 1, title: "Milk", by: "ana page", on_date: "2026-12-28" },
    ]);
    expect(yield* ask("outside")).toBe("undefined undefined undefined undefined");
  }).pipe(Effect.provide(Processes)),
);

it.live("saves nothing when a function throws, and passes on what it said", () =>
  Effect.gen(function* () {
    const ask = yield* asking;

    expect(yield* Effect.flip(ask("addAndThrow"))).toMatchObject({
      message: "It's already on the list.",
    });
    expect(yield* ask("items")).toEqual([]);
  }).pipe(Effect.provide(Processes)),
);

it.live("saves nothing when SQL ends the transaction itself", () =>
  Effect.gen(function* () {
    const ask = yield* asking;

    expect(yield* Effect.flip(ask("escape"))).toMatchObject({ message: "Nothing should stay." });
    expect(yield* Effect.flip(ask("escapeQuietly"))).toMatchObject({
      message: expect.stringContaining("nothing was saved"),
    });
    expect(yield* ask("names")).toEqual([]);
  }).pipe(Effect.provide(Processes)),
);

it.live("serves big results one after another", () =>
  Effect.gen(function* () {
    const ask = yield* asking;

    yield* Effect.forEach(Array.from({ length: 120 }), () => ask("heavy"), { discard: true });
  }).pipe(Effect.provide(Processes)),
);

it.live("doesn't let a nook grow past 500 MB", () =>
  Effect.gen(function* () {
    const ask = yield* asking;

    expect(yield* Effect.flip(ask("grow"))).toMatchObject({
      message: "database or disk is full",
    });
    expect(yield* ask("items")).toEqual([]);
  }).pipe(Effect.provide(Processes)),
);

it.live("stops what takes too long, even in the middle of writing, and goes on after", () =>
  Effect.gen(function* () {
    const ask = yield* asking;

    yield* ask("add", { title: "Milk" });
    expect(yield* Effect.flip(ask("addForever"))).toMatchObject({
      message: "It took longer than 1s, so it was stopped.",
    });
    expect((yield* ask("items")).map(({ title }: { title: string }) => title)).toEqual(["Milk"]);
  }).pipe(
    Effect.provide(
      NookProcesses.layerWith({ call: Duration.seconds(1) }).pipe(Layer.provideMerge(fiveNooks)),
    ),
  ),
);

it.live("stops what uses too much memory or computes too much, and returns too much", () =>
  Effect.gen(function* () {
    const ask = yield* asking;

    yield* Effect.forEach(
      [
        ["one", "fill", "It used too much memory, so it was stopped."],
        ["two", "hoard", "It used too much memory."],
        ["three", "spin", "It computed for too long."],
        ["four", "big", "It returned more than 1 MB. Return less at once."],
      ] as const,
      ([id, name, message]) =>
        Effect.gen(function* () {
          expect(yield* Effect.flip(ask(name, {}, id)), name).toMatchObject({ message });
          expect(yield* ask("items", {}, id)).toEqual([]);
        }),
      { concurrency: "unbounded" },
    );
  }).pipe(
    Effect.provide(
      NookProcesses.layerWith({ call: Duration.seconds(50) }).pipe(Layer.provideMerge(fiveNooks)),
    ),
  ),
);

it.live("only lets functions touch rows, and queries only read them", () =>
  Effect.gen(function* () {
    const ask = yield* asking;
    const refused = { message: expect.stringContaining("can only read") };

    expect(yield* Effect.flip(ask("sneak"))).toMatchObject(refused);
    expect(
      yield* Effect.flip(ask("sql", { sql: "delete from items; delete from names" })),
    ).toMatchObject({ message: expect.stringContaining("one statement") });
    for (const sql of [
      "attach database '/tmp/other.db' as other",
      "pragma user_version = 3",
      "commit",
      "drop table items",
      "create table more (id integer)",
      "alter table items add column more text",
      "create trigger t after insert on items begin select 1; end",
    ]) {
      expect(yield* Effect.flip(ask("sql", { sql })), sql).toMatchObject(refused);
    }
    expect(yield* ask("items")).toEqual([]);
  }).pipe(Effect.provide(Processes)),
);

it.live("refuses input that doesn't fit before running anything", () =>
  Effect.gen(function* () {
    const ask = yield* asking;

    for (const [input, says] of [
      [{}, 'Missing key at ["title"]'],
      [{ title: "" }, "length of at least 1"],
      [{ title: 3 }, "Expected string"],
      [{ title: "Milk", nots: "typo" }, '["nots"]'],
      ["Milk", "Expected"],
    ] as const) {
      expect(yield* Effect.flip(ask("add", input)), says).toMatchObject({
        message: expect.stringContaining(says),
      });
    }
    expect(yield* ask("items")).toEqual([]);
  }).pipe(Effect.provide(Processes)),
);

it.live("keeps calls in order, and finishes one nobody waits for anymore", () =>
  Effect.gen(function* () {
    const ask = yield* asking;
    const titles = Array.from({ length: 12 }, (_, index) => `Item ${index}`);

    yield* Effect.forEach(titles, (title) => ask("add", { title }), {
      concurrency: "unbounded",
    });
    yield* ask("add", { title: "Left behind" }).pipe(Effect.timeoutOption("1 millis"));
    expect((yield* ask("items")).map(({ title }: { title: string }) => title)).toEqual([
      ...titles,
      "Left behind",
    ]);
  }).pipe(Effect.provide(Processes)),
);
