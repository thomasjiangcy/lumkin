import { randomUUID } from "node:crypto";

import { Clock, Effect } from "effect";
import { SqlClient } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { hold } from "#held/actions.ts";
import type { Home } from "./home.ts";
import { publishingIn } from "./nooks/publishing-things.ts";

const email = {
  kind: "email",
  account: "gone@example.com",
  to: ["cy@example.com"],
  cc: [],
  bcc: [],
  subject: "Dinner",
  text: "Is 7pm still fine?",
  replyTo: null,
} as const;

export const letterIn = (threadId: string, home: Home) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const now = yield* Clock.currentTimeMillis;
    const callId = "letter";
    const call = { id: callId, name: "email__compose", arguments: {} };
    const held = yield* hold({ threadId, callId }, email);

    yield* Effect.forEach(
      [
        {
          type: "model-responded",
          data: {
            api: "openai-responses",
            provider: "openai",
            model: "gpt",
            content: [{ type: "toolCall", ...call }],
            stopReason: "toolUse",
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          },
        },
        {
          type: "tool-started",
          data: { toolCallId: callId, name: call.name, arguments: call.arguments },
        },
        {
          type: "tool-finished",
          data: {
            toolCallId: callId,
            content: [{ type: "text", text: "Showed it." }],
            isError: false,
            held,
          },
        },
        { type: turnFinished, data: { reason: "done" } },
      ],
      ({ type, data }) =>
        sql`insert into events ${sql.insert({
          id: randomUUID(),
          thread_id: threadId,
          type,
          data: JSON.stringify(data),
          created_at: now,
        })}`,
      { discard: true },
    );
  }).pipe(Effect.provide(publishingIn(home.root)), Effect.scoped);
