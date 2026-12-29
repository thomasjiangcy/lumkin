import { Effect, Option, Schema } from "effect";

import type { Place } from "#connections/telegram.ts";
import { questionFor } from "#external/threads.ts";
import { Saved, written } from "./written.ts";

export interface Places {
  readonly first: Place;
  readonly rest: Place;
}

export const anywhere: Places = { first: {}, rest: {} };

export const placesFor = Effect.fn("telegram.placesFor")(function* (
  externalThreadId: string,
  eventId: string,
) {
  const question = yield* questionFor(externalThreadId, eventId);

  if (Option.isNone(question)) {
    return anywhere;
  }
  const { externalId, payload } = question.value;
  const asked = written(yield* Schema.decodeEffect(Saved)(payload).pipe(Effect.orDie));
  const topic = Option.flatMapNullishOr(asked, (message) =>
    message.is_topic_message === true ? message.message_thread_id : undefined,
  );
  const rest: Place = Option.match(topic, {
    onNone: () => ({}),
    onSome: (message_thread_id) => ({ message_thread_id }),
  });

  return {
    first: {
      ...rest,
      reply_parameters: { message_id: Number(externalId), allow_sending_without_reply: true },
    },
    rest,
  } satisfies Places;
});
