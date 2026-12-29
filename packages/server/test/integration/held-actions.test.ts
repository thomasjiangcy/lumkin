import { expect, it } from "@effect/vitest";
import { Duration, Effect, Layer, Option } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { turnFinished } from "@lumkin/api/events.ts";
import { EmailServices } from "#email/services.ts";
import { type Action, approve, heldIn, hold } from "#held/actions.ts";
import { CarryOutHeld } from "#held/carry-out.ts";
import { claimThread } from "#thread/claims.ts";
import { appendEvent } from "#thread/events.ts";
import { addInput, takeInputs } from "#thread/queue.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toListeners } from "#updates.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { main, NewDatabase, nothing, OnlyOwnCalendars, owner } from "./new-database.ts";
import { ServedLumkin } from "./one-person.ts";
import { soon } from "./waiting.ts";

const email: Action = {
  kind: "email",
  account: "gone@example.com",
  to: ["cy@example.com"],
  cc: [],
  bcc: [],
  subject: "Dinner",
  text: "Is 7pm still fine?",
  replyTo: null,
};

const only = Effect.map(heldIn(main, ["card"]), ([held]) => held);

it.live("waits five seconds after a yes before anything goes, without being asked", () =>
  Effect.gen(function* () {
    const id = yield* hold({ threadId: main, callId: "card" }, email);
    yield* approve(id);
    const reaches = (state: string) =>
      TestClock.withLive(
        soon(
          Effect.flatMap(only, (held) =>
            held?.state === state ? Effect.succeed(held) : Effect.fail("Not yet"),
          ),
        ),
      );

    yield* TestClock.adjust(Duration.millis(4900));
    yield* TestClock.withLive(Effect.sleep(Duration.millis(50)));
    expect(yield* only).toMatchObject({ state: "going" });
    yield* TestClock.adjust(Duration.millis(200));
    expect(yield* reaches("failed")).toMatchObject({
      problem: "gone@example.com isn't connected any more.",
    });
  }).pipe(
    Effect.provide(
      CarryOutHeld.pipe(
        Layer.provide([EmailServices.layerFrom<never>(), OnlyOwnCalendars]),
        Layer.provideMerge(Layer.mergeAll(NewDatabase, inProcess, toListeners, TestClock.layer())),
      ),
    ),
  ),
);

const TestServer = SignedInAsOwner.pipe(Layer.provideMerge(ServedLumkin));

const press = (id: string, button: string, body: unknown = {}) =>
  HttpClientRequest.post(`/held/${id}/${button}`).pipe(
    HttpClientRequest.bodyJsonUnsafe(body),
    HttpClient.execute,
    Effect.map(({ status }) => status),
  );

const read = (query = "") =>
  Effect.flatMap(HttpClient.get(`/threads/main/events${query}`), ({ json }) => json);

it.live("shows a card with its thread for as long as it's there, and takes the owner's taps", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = yield* hold({ threadId: main, callId: "card" }, email);
    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    const claim = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(claim);
    yield* appendEvent(claim, {
      type: "tool-started",
      data: { toolCallId: "card", name: "email__compose", arguments: {} },
    });
    yield* appendEvent(claim, {
      type: "tool-finished",
      data: { toolCallId: "card", content: [], isError: false, held: id },
    });
    const { seq } = yield* appendEvent(claim, { type: turnFinished, data: { reason: "done" } });

    expect(yield* read()).toMatchObject({
      events: [
        { type: "input" },
        { type: "tool-finished", data: { held: id } },
        { type: turnFinished },
      ],
      held: [{ id, toolCallId: "card", state: "waiting", action: email }],
    });
    expect(yield* press(id, "undo")).toBe(404);
    expect(yield* press(id, "approve")).toBe(204);
    expect(yield* press(id, "undo")).toBe(204);
    expect(yield* press(id, "answer", { choice: "ALLOW_ONCE" })).toBe(404);
    expect(yield* press(nothing, "approve")).toBe(404);
    expect(yield* press(id, "discard")).toBe(204);
    expect(yield* read(`?after=${seq}`)).toMatchObject({
      events: [],
      held: [{ id, state: "dropped" }],
    });

    yield* sql`update held_actions set told = 1`;
    expect(yield* read(`?after=${seq}`)).toMatchObject({ held: [] });
    expect(yield* read()).toMatchObject({ held: [{ id, state: "dropped" }] });
  }).pipe(Effect.provide(TestServer)),
);
