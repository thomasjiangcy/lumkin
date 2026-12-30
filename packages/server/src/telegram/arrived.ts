import { Option, Schema } from "effect";

import type { Update } from "#telegram/telegram.ts";
import type { Arrived, ExternalThread } from "#external/channel.ts";
import { readMessage } from "./message.ts";

const away = new Set(["left", "kicked"]);
const groups = new Set(["group", "supergroup"]);

const Raw = Schema.Struct({
  message: Schema.optionalKey(Schema.Unknown),
  edited_message: Schema.optionalKey(Schema.Unknown),
});

const externalOf = ({
  id,
  type,
  title,
}: NonNullable<Update["message"]>["chat"]): Option.Option<ExternalThread> => {
  const audience = groups.has(type) ? "shared" : type === "private" ? "private" : undefined;

  return audience === undefined
    ? Option.none()
    : Option.some({ id: String(id), audience, ...(title === undefined ? {} : { name: title }) });
};

const membershipIn = ({
  chat,
  from,
  old_chat_member: before,
  new_chat_member: after,
}: NonNullable<Update["my_chat_member"]>): Option.Option<Arrived> => {
  const id = String(chat.id);

  if (chat.type === "private") {
    return Option.some({
      kind: "blocked",
      externalId: id,
      by: id,
      blocked: after.status === "kicked",
    });
  }
  return away.has(before.status) && !away.has(after.status)
    ? Option.some({
        kind: "added",
        external: { id, ...(chat.title === undefined ? {} : { name: chat.title }) },
        by: String(from.id),
        broadcast: !groups.has(chat.type),
      })
    : Option.none();
};

const messageIn = (
  username: string,
  updateId: number,
  { chat, from, text, migrate_from_chat_id: formerly }: NonNullable<Update["message"]>,
  payload: unknown,
): Option.Option<Arrived> => {
  if (chat.type === "private" && text !== undefined && from !== undefined) {
    const code = /^\/start (\S+)$/.exec(text)?.[1];

    if (code !== undefined) {
      const by = { id: String(from.id), name: from.first_name };

      return Option.some({ kind: "code", externalId: String(chat.id), by, code });
    }
    if (text === "/start") {
      return Option.none();
    }
  }
  return Option.map(
    Option.all({ external: externalOf(chat), message: readMessage(username, payload) }),
    ({ external, message }) => ({
      kind: "message",
      id: String(updateId),
      external: { ...external, ...(formerly === undefined ? {} : { formerly: String(formerly) }) },
      message,
    }),
  );
};

const reactionIn = (
  updateId: number,
  { chat, message_id, user, date, new_reaction }: NonNullable<Update["message_reaction"]>,
): Option.Option<Arrived> => {
  const latest = new_reaction.at(-1);

  if (user === undefined || (latest !== undefined && latest.emoji === undefined)) {
    return Option.none();
  }
  return Option.map(externalOf(chat), (external) => ({
    kind: "response",
    id: String(updateId),
    external,
    by: { id: String(user.id), name: user.first_name },
    at: date * 1000,
    to: String(message_id),
    response: {
      kind: "reaction",
      ...(latest?.emoji === undefined ? {} : { reaction: latest.emoji }),
    },
  }));
};

const voteIn = (
  updateId: number,
  { poll_id: pollId, user, option_ids }: NonNullable<Update["poll_answer"]>,
): Option.Option<Arrived> =>
  Option.map(Option.fromUndefinedOr(user), ({ id, first_name: name }) => ({
    kind: "poll-vote",
    id: String(updateId),
    pollId,
    by: { id: String(id), name },
    response: { kind: "votes", options: option_ids.map(String) },
  }));

export const arrivedIn = (username: string, update: Update): Option.Option<Arrived> => {
  const { callback_query: query, my_chat_member: membership, edited_message: edit } = update;

  if (query !== undefined) {
    return Option.some({
      kind: "press",
      id: query.id,
      by: String(query.from.id),
      ...(query.data === undefined ? {} : { button: query.data }),
    });
  }
  if (update.message_reaction !== undefined) {
    return reactionIn(update.update_id, update.message_reaction);
  }
  if (update.poll_answer !== undefined) {
    return voteIn(update.update_id, update.poll_answer);
  }
  if (membership !== undefined) {
    return membershipIn(membership);
  }
  return Option.flatMap(Schema.decodeUnknownOption(Raw)(update.raw), (raw) => {
    if (edit !== undefined) {
      return Option.map(
        Option.all({
          external: externalOf(edit.chat),
          message: readMessage(username, raw.edited_message),
        }),
        (both) => ({ kind: "edit", ...both }),
      );
    }
    return update.message === undefined
      ? Option.none()
      : messageIn(username, update.update_id, update.message, raw.message);
  });
};
