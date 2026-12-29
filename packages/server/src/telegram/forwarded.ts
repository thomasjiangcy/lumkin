import { Option, Schema } from "effect";

const Forwarded = Schema.Union([
  Schema.Struct({
    sender_user: Schema.Struct({
      first_name: Schema.String,
      last_name: Schema.optionalKey(Schema.String),
    }),
  }),
  Schema.Struct({ sender_user_name: Schema.String }),
  Schema.Struct({ sender_chat: Schema.Struct({ title: Schema.String }) }),
  Schema.Struct({ chat: Schema.Struct({ title: Schema.String }) }),
]);

export const forwardedFrom = ({ forward_origin: origin }: Readonly<Record<string, unknown>>) =>
  origin === undefined
    ? undefined
    : Option.match(Schema.decodeUnknownOption(Forwarded)(origin), {
        onNone: () => "unknown",
        onSome: (from) =>
          "sender_user" in from
            ? [from.sender_user.first_name, from.sender_user.last_name].filter(Boolean).join(" ")
            : "sender_user_name" in from
              ? from.sender_user_name
              : "sender_chat" in from
                ? from.sender_chat.title
                : from.chat.title,
      });
