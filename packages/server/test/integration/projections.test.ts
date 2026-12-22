import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

import type { ModelResponded } from "@lumkin/api/events.ts";
import { claimThread } from "#thread/claims.ts";
import { appendEvent } from "#thread/events.ts";
import { addInput, takeInputs } from "#thread/queue.ts";
import { toListeners } from "#updates.ts";
import { main, NewDatabase, owner } from "./new-database.ts";

const responded = (content: (typeof ModelResponded.Type)["content"]) =>
  ({
    type: "model-responded",
    data: {
      api: "test",
      provider: "test",
      model: "test",
      content,
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
      stopReason: "stop",
    },
  }) as const;

const projected = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return {
    messages: yield* sql`select * from message_text order by seq`,
    calls: yield* sql`select * from tool_call order by started_at, id`,
  };
});

const file = {
  type: "file",
  hash: "abc",
  mediaType: "image/png",
  size: 3,
  name: "cat.png",
} as const;

it.live(
  "projects each message's text and each tool call into its own table as its events are added",
  () =>
    Effect.gen(function* () {
      yield* addInput({
        threadId: main,
        data: { authorId: owner, content: [{ type: "text", text: "Find my report." }, file] },
      });
      const claim = Option.getOrThrow(yield* claimThread());
      const [input] = yield* takeInputs(claim);
      const reply = yield* appendEvent(
        claim,
        responded([
          { type: "thinking", thinking: "Search for it." },
          { type: "text", text: "Looking." },
          { type: "toolCall", id: "call-1", name: "find", arguments: { query: "report" } },
        ]),
      );
      const started = yield* appendEvent(claim, {
        type: "tool-started",
        data: { toolCallId: "call-1", name: "find", arguments: { query: "report" } },
      });

      expect(yield* projected).toEqual({
        messages: [
          {
            event_id: input?.id,
            seq: input?.seq,
            thread_id: main,
            author_id: owner,
            sent_at: input?.type === "input" ? input.data.receivedAt : undefined,
            text: "Find my report.",
          },
          {
            event_id: reply.id,
            seq: reply.seq,
            thread_id: main,
            author_id: null,
            sent_at: reply.createdAt,
            text: "Looking.",
          },
        ],
        calls: [
          {
            id: "call-1",
            thread_id: main,
            name: "find",
            input: '{"query":"report"}',
            started_at: started.createdAt,
            result: null,
            failed: null,
            finished_at: null,
          },
        ],
      });

      yield* appendEvent(claim, {
        type: "tool-started",
        data: { toolCallId: "call-1", name: "find", arguments: { query: "report" } },
      });
      const finished = yield* appendEvent(claim, {
        type: "tool-finished",
        data: {
          toolCallId: "call-1",
          content: [{ type: "text", text: "reports/q3.pdf" }, file],
          isError: false,
        },
      });
      yield* appendEvent(
        claim,
        responded([{ type: "toolCall", id: "call-2", name: "find", arguments: {} }]),
      );

      expect((yield* projected).calls).toEqual([
        expect.objectContaining({
          id: "call-1",
          started_at: started.createdAt,
          result: "reports/q3.pdf",
          failed: 0,
          finished_at: finished.createdAt,
        }),
      ]);
      expect((yield* projected).messages).toHaveLength(2);
    }).pipe(Effect.provide([NewDatabase, toListeners])),
);
