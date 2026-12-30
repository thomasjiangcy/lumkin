import { Option, Schema } from "effect";

import type { Message } from "#external/channel.ts";
import { fileIn } from "./attachments.ts";
import { askedIn, whatIsIn } from "./described.ts";
import { forwardedFrom } from "./forwarded.ts";
import { quoteIn } from "./quotes.ts";
import { isLumkin, Payload, repliedTo, tags, type Written, written } from "./written.ts";

const InChat = Schema.Struct({ chat: Schema.Struct({ id: Schema.Finite }) });

const Elsewhere = Schema.Struct({ external_reply: Schema.Struct({ origin: Schema.Unknown }) });

const time = (seconds: unknown) => (typeof seconds === "number" ? seconds * 1000 : undefined);

const senderOf = (username: string, message: Written) => {
  const { from } = message;

  return from === undefined
    ? {}
    : {
        from: {
          id: String(from.id),
          name: from.first_name,
          is: isLumkin(username, message)
            ? ("lumkin" as const)
            : from.is_bot === true
              ? ("bot" as const)
              : ("person" as const),
        },
      };
};

const enclosedIn = (payload: typeof Payload.Type, chat: number, message: number) => {
  const described = whatIsIn(payload);

  return {
    ...(described === undefined ? {} : { described }),
    ...Option.match(askedIn(payload), { onNone: () => ({}), onSome: (asked) => ({ asked }) }),
    ...Option.match(fileIn(payload, { chat, message }), {
      onNone: () => ({}),
      onSome: (file) => ({ file }),
    }),
  };
};

const repliesToIn = (
  username: string,
  payload: typeof Payload.Type,
  message: Written,
  chat: number,
): Pick<Message, "repliesTo"> => {
  const original = Option.flatMap(
    Option.filter(Option.fromUndefinedOr(message.reply_to_message), () =>
      Option.isSome(repliedTo(message)),
    ),
    (reply) => read(username, reply, chat),
  );

  if (Option.isSome(original)) {
    return { repliesTo: { message: original.value } };
  }
  return Option.match(Schema.decodeUnknownOption(Elsewhere)(payload), {
    onNone: () => ({}),
    onSome: ({ external_reply: { origin } }) => ({
      repliesTo: { elsewhere: forwardedFrom({ forward_origin: origin }) ?? "unknown" },
    }),
  });
};

const read = (username: string, payload: unknown, chat: number): Option.Option<Message> =>
  Option.map(
    Option.all({ all: Schema.decodeUnknownOption(Payload)(payload), message: written(payload) }),
    ({ all, message }) => {
      const sentAt = time(all.date);
      const editedAt = time(all.edit_date);
      const forwarded = forwardedFrom(all);
      const quote = quoteIn(all);

      return {
        id: String(message.message_id),
        payload,
        ...senderOf(username, message),
        ...(sentAt === undefined ? {} : { sentAt }),
        ...(editedAt === undefined ? {} : { editedAt }),
        text: message.text ?? message.caption ?? "",
        ...(message.text === undefined
          ? { enclosed: enclosedIn(all, chat, message.message_id) }
          : {}),
        tagsLumkin: tags(username, message),
        ...(forwarded === undefined ? {} : { forwardedFrom: forwarded }),
        ...repliesToIn(username, all, message, chat),
        ...(quote === undefined ? {} : { quote }),
      };
    },
  );

export const readMessage = (username: string, payload: unknown) =>
  Option.flatMap(Schema.decodeUnknownOption(InChat)(payload), ({ chat }) =>
    read(username, payload, chat.id),
  );
