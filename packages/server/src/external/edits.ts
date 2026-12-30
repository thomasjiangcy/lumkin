import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

import { type Channel, type Edit, readSaved } from "./channel.ts";
import { correct } from "./corrections.ts";
import { passOn } from "./messages.ts";
import { addressesLumkin, isFromPerson } from "./said.ts";
import { changeReceived, findThread, receivedAs } from "./threads.ts";

export const edited = Effect.fn("external.edited")(function* (
  channel: Channel,
  { external, message }: Edit,
) {
  const linked = yield* findThread(channel.provider, external.id);

  if (Option.isNone(linked)) {
    return;
  }
  const received = yield* receivedAs(linked.value.id, message.id);

  if (Option.isNone(received)) {
    return;
  }
  const { seq, queueId, payload } = received.value;

  const isNothingNew = Option.exists(
    readSaved(channel, payload),
    ({ from, text }) => text === message.text || from?.id !== message.from?.id,
  );

  if (isNothingNew) {
    return;
  }
  const sql = yield* SqlClient.SqlClient;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* changeReceived(linked.value.id, message.id, message.payload);

      if (queueId !== null && isFromPerson(message)) {
        yield* correct(channel, linked.value, queueId, message);
      }
    }),
  );

  if (queueId === null && external.audience === "shared" && addressesLumkin(message)) {
    yield* passOn(channel, linked.value, message, { seq });
  }
});
