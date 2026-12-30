import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

import { threadChanged } from "#thread/events.ts";
import { deleteMessage } from "#thread/queue.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { type Channel, type Deletion, readSaved } from "./channel.ts";
import { changeReceived, findThread, forgetCorrection, receivedAs } from "./threads.ts";

export const deleted = Effect.fn("external.deleted")(function* (
  channel: Channel,
  { external, by, byAdmin, messageId }: Deletion,
) {
  const linked = yield* findThread(channel.provider, external.id);

  if (Option.isNone(linked)) {
    return;
  }
  const { id, threadId } = linked.value;
  const received = yield* receivedAs(id, messageId);

  if (Option.isNone(received)) {
    return;
  }
  const { queueId, payload } = received.value;
  const mayDelete = Option.exists(
    readSaved(channel, payload),
    ({ from }) => byAdmin || from?.id === by,
  );

  if (!mayDelete) {
    return;
  }
  const sql = yield* SqlClient.SqlClient;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* changeReceived(id, messageId, null);

      if (queueId !== null) {
        yield* forgetCorrection(id, queueId);
        yield* deleteMessage(threadId, queueId);
      }
    }),
  );
  yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
  yield* threadChanged(threadId);
});
