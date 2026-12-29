import { Option, Schema } from "effect";

export const Payload = Schema.Record(Schema.String, Schema.Unknown);

export const Saved = Schema.fromJsonString(Payload);

const Entities = Schema.optionalKey(
  Schema.Array(Schema.Struct({ type: Schema.String, offset: Schema.Int, length: Schema.Int })),
);

const Written = Schema.Struct({
  message_id: Schema.Int,
  from: Schema.optionalKey(
    Schema.Struct({
      id: Schema.Number,
      first_name: Schema.String,
      username: Schema.optionalKey(Schema.String),
      is_bot: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  text: Schema.optionalKey(Schema.String),
  caption: Schema.optionalKey(Schema.String),
  entities: Entities,
  caption_entities: Entities,
  is_topic_message: Schema.optionalKey(Schema.Boolean),
  message_thread_id: Schema.optionalKey(Schema.Int),
  reply_to_message: Schema.optionalKey(Payload),
});

export type Written = typeof Written.Type;

export const written = Schema.decodeUnknownOption(Written);

export const isLumkin = (username: string, message: Written) =>
  message.from?.username?.toLowerCase() === username.toLowerCase();

export const repliedTo = (message: Written) =>
  Option.filter(
    Option.flatMap(Option.fromUndefinedOr(message.reply_to_message), written),
    (reply) =>
      !(message.is_topic_message === true && reply.message_id === message.message_thread_id),
  );

const tags = (username: string, message: Written) => {
  const text = message.text ?? message.caption ?? "";
  const handle = `@${username}`.toLowerCase();

  return [...(message.entities ?? []), ...(message.caption_entities ?? [])].some(
    ({ type, offset, length }) => {
      const tagged = text.slice(offset, offset + length).toLowerCase();

      return (
        (type === "mention" && tagged === handle) ||
        (type === "bot_command" && tagged.endsWith(handle))
      );
    },
  );
};

export const forLumkin = (username: string, message: Written) =>
  tags(username, message) ||
  Option.exists(repliedTo(message), (reply) => isLumkin(username, reply));

export const isFromPerson = ({ from }: Written) => from !== undefined && from.is_bot !== true;
