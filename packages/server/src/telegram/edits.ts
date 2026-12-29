import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";

import type { Update } from "#connections/telegram.ts";
import { changeReceived, findThread, receivedAs } from "#external/threads.ts";
import { correct, wordsIn } from "./corrections.ts";
import { passOn } from "./messages.ts";
import { forLumkin, isFromPerson, Payload, Saved, written } from "./written.ts";

const Raw = Schema.Struct({ edited_message: Payload });

export const edited = Effect.fn("telegram.edited")(function* (username: string, update: Update) {
  const { edited_message: payload } = yield* Schema.decodeUnknownEffect(Raw)(update.raw).pipe(
    Effect.orDie,
  );
  const chat = update.edited_message?.chat;
  const message = written(payload);

  if (chat === undefined || Option.isNone(message)) {
    return;
  }
  const external = yield* findThread("telegram", String(chat.id));

  if (Option.isNone(external)) {
    return;
  }
  const externalId = String(message.value.message_id);
  const received = yield* receivedAs(external.value.id, externalId);

  if (Option.isNone(received)) {
    return;
  }
  const { seq, queueId } = received.value;
  const before = yield* Schema.decodeEffect(Saved)(received.value.payload).pipe(Effect.orDie);

  if (wordsIn(before) === wordsIn(payload)) {
    return;
  }
  const sql = yield* SqlClient.SqlClient;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* changeReceived(external.value.id, externalId, payload);

      if (queueId !== null && isFromPerson(message.value)) {
        yield* correct(external.value, queueId, payload);
      }
    }),
  );

  if (queueId === null && chat.type !== "private" && forLumkin(username, message.value)) {
    yield* passOn(username, external.value, chat.id, payload, { seq });
  }
});
