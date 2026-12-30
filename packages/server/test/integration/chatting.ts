import type { Effect } from "effect";

import type { startTelegramBot } from "./connections/telegram-api.ts";

type Bot = Effect.Success<ReturnType<typeof startTelegramBot>>;

export const chatting = (bot: Bot, username: string) => {
  const handle = `@${username}`;
  let last = 0;
  const arrives = (fields: Record<string, unknown>) => {
    last += 1;
    const update = { update_id: last, ...fields };
    bot.receive({ ...update, raw: update });
  };

  return {
    says: (from: number, text: string, chat = from, title?: string, topic?: number) => {
      const id = last + 1;
      arrives({
        message: {
          message_id: id,
          date: 1_797_500_000,
          chat: {
            id: chat,
            type: chat < 0 ? "group" : "private",
            ...(title === undefined ? {} : { title }),
          },
          from: { id: from, is_bot: false, first_name: `Person ${from}` },
          text,
          ...(topic === undefined ? {} : { is_topic_message: true, message_thread_id: topic }),
          ...(text.startsWith(handle)
            ? { entities: [{ type: "mention", offset: 0, length: handle.length }] }
            : {}),
        },
      });
    },
    adds: (from: number, chat: number) =>
      arrives({
        my_chat_member: {
          chat: { id: chat, type: "group" },
          from: { id: from },
          old_chat_member: { status: "left" },
          new_chat_member: { status: "member" },
        },
      }),
    becomesSupergroup: (chat: number, next: number) =>
      arrives({
        message: {
          message_id: last + 1,
          date: 1_797_500_000,
          chat: { id: next, type: "supergroup" },
          migrate_from_chat_id: chat,
        },
      }),
    unblocks: (from: number) =>
      arrives({
        my_chat_member: {
          chat: { id: from, type: "private" },
          from: { id: from },
          old_chat_member: { status: "kicked" },
          new_chat_member: { status: "member" },
        },
      }),
    reacts: (from: number, to: number, emoji?: string, chat = from) =>
      arrives({
        message_reaction: {
          chat: { id: chat, type: chat < 0 ? "group" : "private" },
          message_id: to,
          user: { id: from, is_bot: false, first_name: `Person ${from}` },
          date: 1_797_500_000,
          old_reaction: [],
          new_reaction: emoji === undefined ? [] : [{ type: "emoji", emoji }],
        },
      }),
    votes: (from: number, poll: number, ...options: ReadonlyArray<number>) =>
      arrives({
        poll_answer: {
          poll_id: `poll-${poll}`,
          user: { id: from, is_bot: false, first_name: `Person ${from}` },
          option_ids: options,
        },
      }),
    lastSent: bot.lastSent,
    presses: (from: number, data: string) =>
      arrives({ callback_query: { id: `press-${last + 1}`, from: { id: from }, data } }),
    told: (chat: number) =>
      bot.asked
        .filter(({ method, body }) => method === "sendMessage" && body["chat_id"] === chat)
        .map(({ body }) => body["text"]),
    did: (method: string) => bot.asked.filter((each) => each.method === method),
  };
};
