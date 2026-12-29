import { Option } from "effect";

import type { Place } from "#connections/telegram.ts";
import type { Destination } from "#external/channel.ts";
import { written } from "./written.ts";

export interface Places {
  readonly first: Place;
  readonly rest: Place;
}

export const placesFor = ({ externalId, question }: Destination): Places => {
  if (question === undefined) {
    return { first: {}, rest: {} };
  }
  const asked = { message_id: Number(question.id) };

  if (question.externalId !== externalId) {
    return {
      first: { reply_parameters: { chat_id: Number(question.externalId), ...asked } },
      rest: {},
    };
  }
  const topic = Option.flatMapNullishOr(written(question.payload), (message) =>
    message.is_topic_message === true ? message.message_thread_id : undefined,
  );
  const rest: Place = Option.match(topic, {
    onNone: () => ({}),
    onSome: (message_thread_id) => ({ message_thread_id }),
  });

  return {
    first: { ...rest, reply_parameters: { ...asked, allow_sending_without_reply: true } },
    rest,
  };
};
