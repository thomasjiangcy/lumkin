import { randomUUID } from "node:crypto";

import { describe, expect, it } from "@effect/vitest";
import { Clock, Duration, Effect, Layer, Option } from "effect";
import { SqlClient } from "effect/sql";

import { notesWork } from "#notes/background.ts";
import { Models } from "#model/models.ts";
import { noTries, quietThread, workNext } from "#notes/quiet.ts";
import { toListeners } from "#updates.ts";
import { WithoutModel } from "../embedding-model.ts";
import { calls, emulatedModel, setRules, startEmulator } from "./emulator.ts";
import { main, NewDatabase, owner, side } from "./new-database.ts";
import { logged } from "./logged.ts";

const Services = WithoutModel.pipe(Layer.provideMerge(Layer.merge(NewDatabase, toListeners)));

const ago = (minutes: number) =>
  Effect.map(Clock.currentTimeMillis, (now) => now - minutes * 60_000);

const says = (threadId: string, minutesAgo: number, more: object = {}) =>
  Effect.flatMap(ago(minutesAgo), (receivedAt) =>
    logged(
      threadId,
      "input",
      {
        queueId: randomUUID(),
        authorId: owner,
        receivedAt,
        content: [{ type: "text", text: "Mei likes tea." }],
        ...more,
      },
      receivedAt,
    ),
  );

const ends = (threadId: string, minutesAgo: number) =>
  Effect.flatMap(ago(minutesAgo), (at) =>
    logged(threadId, "turn-finished", { reason: "done" }, at),
  );

const refused = (threadId: string, minutesAgo: number, text: string) =>
  Effect.gen(function* () {
    const at = yield* ago(minutesAgo);

    yield* says(threadId, minutesAgo, { content: [{ type: "text", text }] });
    yield* logged(
      threadId,
      "model-responded",
      {
        api: "openai-responses",
        provider: "openai",
        model: "gpt-x",
        content: [],
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        stopReason: "error",
        error: { message: "Refused.", reason: "ContentPolicyError" },
      },
      at,
    );
    yield* logged(threadId, "turn-finished", { reason: "failed" }, at);
  });

const answered = {
  reply: [{ type: "object", value: { notes: [], skipped: [], offers: [], answered: [] } }],
};

const modelAt = (url: string) =>
  Layer.succeed(Models, {
    current: Effect.succeed(
      Option.some({
        provider: "openai_api" as const,
        name: "test",
        effort: undefined,
        layer: emulatedModel(url),
        small: emulatedModel(url),
      }),
    ),
    strongest: Effect.succeedNone,
    chosen: () => Effect.succeedNone,
    check: () => Effect.void,
    listOf: () => Effect.succeedNone,
  });

describe("which thread is written about next", () => {
  it.live("is one whose people went quiet 5 minutes ago, the oldest first", () =>
    Effect.gen(function* () {
      yield* says(main, 4);
      yield* ends(main, 4);
      expect(yield* quietThread()).toBeUndefined();

      yield* says(side, 7);
      expect(yield* quietThread()).toBeUndefined();

      yield* ends(side, 1);
      expect(yield* quietThread()).toBe(side);
    }).pipe(Effect.provide(Services)),
  );

  it.live("is also a busy one, once people have sent 30 messages", () =>
    Effect.gen(function* () {
      yield* Effect.forEach(Array.from({ length: 29 }), () => says(main, 1), { discard: true });
      yield* ends(main, 0);
      expect(yield* quietThread()).toBeUndefined();

      yield* says(main, 0);
      yield* ends(main, 0);
      expect(yield* quietThread()).toBe(main);
    }).pipe(Effect.provide(Services)),
  );

  it.live("is never one where only an automation asked", () =>
    Effect.gen(function* () {
      yield* says(main, 9, { automationId: randomUUID() });
      yield* ends(main, 8);

      expect(yield* quietThread()).toBeUndefined();
    }).pipe(Effect.provide(Services)),
  );
});

it.live("never writes notes about a thread that builds a nook", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    yield* says(side, 9);
    yield* ends(side, 8);
    expect(yield* quietThread()).toBe(side);

    yield* sql`insert into nook_builds ${sql.insert({
      id: randomUUID(),
      nook_id: randomUUID(),
      name: "Recipes",
      thread_id: side,
      from_thread_id: main,
      model: "{}",
      designs: 1,
      created_at: 0,
    })}`;
    expect(yield* quietThread()).toBeUndefined();
  }).pipe(Effect.provide(Services)),
);

describe("writing about the next thread", () => {
  it.live("goes straight on until there's nothing left, and then looks every 30 seconds", () =>
    Effect.gen(function* () {
      const { url } = yield* startEmulator([]);
      const next = workNext(notesWork, { failed: 2, bad: 1 }).pipe(Effect.provide(modelAt(url)));
      yield* setRules(url, [{ id: "none", match: {}, ...answered }]);
      yield* says(main, 60);
      yield* says(main, 30);
      yield* ends(main, 30);

      expect(yield* next).toEqual({ tries: noTries, wait: Duration.zero });
      expect(yield* next).toEqual({ tries: noTries, wait: Duration.zero });
      expect((yield* next).wait).toEqual(Duration.seconds(30));
      expect(yield* calls(url)).toHaveLength(2);
    }).pipe(Effect.scoped, Effect.provide(Services)),
  );

  it.live("tries three times when the answer is no use, and then goes on without it", () =>
    Effect.gen(function* () {
      const { url } = yield* startEmulator([]);
      const next = (tries: typeof noTries) =>
        workNext(notesWork, tries).pipe(Effect.provide(modelAt(url)));
      yield* setRules(url, [
        { id: "bad", match: {}, reply: [{ type: "object", value: { nothing: true } }] },
      ]);
      yield* says(main, 60);
      yield* ends(main, 60);

      const first = yield* next(noTries);
      expect(first).toEqual({ tries: { failed: 1, bad: 1 }, wait: Duration.minutes(1) });
      const second = yield* next(first.tries);
      expect(second).toEqual({ tries: { failed: 2, bad: 2 }, wait: Duration.minutes(2) });
      expect(yield* next(second.tries)).toEqual({ tries: noTries, wait: Duration.zero });
      expect(yield* quietThread()).toBeUndefined();
    }).pipe(Effect.scoped, Effect.provide(Services)),
  );

  it.live("tries once when the provider refuses, and then goes on without it", () =>
    Effect.gen(function* () {
      const { url } = yield* startEmulator([]);
      const next = workNext(notesWork, noTries).pipe(Effect.provide(modelAt(url)));
      yield* setRules(url, [
        {
          id: "refused",
          match: {},
          error: {
            status: 400,
            type: "invalid_request_error",
            code: "invalid_prompt",
            message: "Your prompt was flagged.",
          },
        },
      ]);
      yield* says(main, 60);
      yield* ends(main, 60);

      expect(yield* next).toEqual({ tries: noTries, wait: Duration.zero });
      expect(yield* calls(url)).toHaveLength(1);
      expect(yield* quietThread()).toBeUndefined();
    }).pipe(Effect.scoped, Effect.provide(Services)),
  );

  it.live("leaves out a message that was refused, and still reads the ones around it", () =>
    Effect.gen(function* () {
      const { url } = yield* startEmulator([]);
      const next = workNext(notesWork, noTries).pipe(Effect.provide(modelAt(url)));
      yield* setRules(url, [{ id: "none", match: {}, ...answered }]);
      yield* says(main, 61);
      yield* ends(main, 61);
      yield* refused(main, 60, "Forbidden words.");
      yield* says(main, 59, { content: [{ type: "text", text: "Ana likes coffee." }] });
      yield* ends(main, 59);

      yield* next;
      const read = JSON.stringify(yield* calls(url));

      expect(read).toContain("Mei likes tea.");
      expect(read).toContain("Ana likes coffee.");
      expect(read).not.toContain("Forbidden words.");
      expect(yield* quietThread()).toBeUndefined();
    }).pipe(Effect.scoped, Effect.provide(Services)),
  );

  it.live("moves on from a thread with only a refused message, to the next one", () =>
    Effect.gen(function* () {
      const { url } = yield* startEmulator([]);
      const next = workNext(notesWork, noTries).pipe(Effect.provide(modelAt(url)));
      yield* setRules(url, [{ id: "none", match: {}, ...answered }]);
      yield* refused(main, 60, "Forbidden words.");
      yield* says(side, 30);
      yield* ends(side, 30);

      expect(yield* quietThread()).toBe(main);
      yield* next;
      expect(yield* calls(url)).toHaveLength(0);
      expect(yield* quietThread()).toBe(side);
      yield* next;
      expect(yield* quietThread()).toBeUndefined();
    }).pipe(Effect.scoped, Effect.provide(Services)),
  );

  it.live("keeps trying, up to an hour apart, while the model can't be reached", () =>
    Effect.gen(function* () {
      const next = (failed: number) =>
        workNext(notesWork, { failed, bad: 0 }).pipe(Effect.provide(modelAt("http://127.0.0.1:9")));
      yield* says(main, 60);
      yield* ends(main, 60);

      expect(yield* next(0)).toEqual({ tries: { failed: 1, bad: 0 }, wait: Duration.minutes(1) });
      expect(yield* next(20)).toEqual({ tries: { failed: 21, bad: 0 }, wait: Duration.hours(1) });
      expect(yield* quietThread()).toBe(main);
    }).pipe(Effect.scoped, Effect.provide(Services)),
  );
});
