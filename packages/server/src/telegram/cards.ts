import { Schema } from "effect";

import type { Ask, ModelSwitch } from "@lumkin/api";
import { stoppedResult } from "@lumkin/api/events.ts";
import { failureWords, type Why } from "@lumkin/api/failures.ts";

import type { Card } from "#connections/telegram.ts";
import { providerNames } from "#model/providers.ts";
import { escape } from "./format.ts";

export interface Asked {
  readonly id: number;
  readonly ask: typeof Ask.Type;
  readonly ranOut: boolean;
}

const needed = { google: "Google", telegram: "Telegram", model: "a model" } as const;

export const freeSearchWords =
  "I'd like to search the web with Parallel for this. It's free up to a limit, and what I search for goes to Parallel.";

export const ranOutWords =
  "Parallel's free searches have run out for now. I can search again later, or now if you sign in to Parallel on Lumkin's page";

const switchQuestion = ({ provider, name }: typeof ModelSwitch.Type) =>
  name === null
    ? `Switch to your ${providerNames[provider]}?`
    : name === ""
      ? `Switch back to your ${providerNames[provider]}'s own model?`
      : `Switch to ${name}?`;

export const cardFor = (
  { id, ask, ranOut }: Asked,
  chatId: number,
  origin: string,
  pageLinked: "button" | "text" = "button",
): Card => {
  const notNow = { text: "Not now", callback_data: `no:${id}` };
  const page = `${origin}/asks/${id}`;

  if (ask.kind === "switch-model") {
    return {
      chat_id: chatId,
      text: escape(`${switchQuestion(ask.to)} It applies from your next message, in every thread.`),
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [[notNow, { text: "Switch", callback_data: `switch:${id}` }]],
      },
    };
  }
  const needs =
    ask.kind === "search"
      ? escape(ranOutWords)
      : `I need ${needed[ask.kind]} for this. You set it up on Lumkin's page`;

  if (ask.kind === "search" && !ranOut) {
    return {
      chat_id: chatId,
      text: escape(freeSearchWords),
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [notNow, { text: "Search with Parallel", callback_data: `search:${id}` }],
        ],
      },
    };
  }
  return pageLinked === "button"
    ? {
        chat_id: chatId,
        text: `${needs}.`,
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [
              notNow,
              {
                text: ask.kind === "search" ? "Sign in to Parallel" : "Set it up",
                url: page,
              },
            ],
          ],
        },
      }
    : {
        chat_id: chatId,
        text: `${needs}:\n\n<code>${escape(page)}</code>`,
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [[notNow]] },
      };
};

const Sent = Schema.fromJsonString(
  Schema.Struct({
    text: Schema.String,
    reply_markup: Schema.Struct({
      inline_keyboard: Schema.Array(
        Schema.Array(Schema.Struct({ callback_data: Schema.optionalKey(Schema.String) })),
      ),
    }),
  }),
);

export const closedText = (payload: string, result: string | null, accepted: boolean | null) => {
  const sent = Schema.decodeUnknownSync(Sent)(payload);
  const pressedWith = (answer: string) =>
    sent.reply_markup.inline_keyboard
      .flat()
      .some(({ callback_data }) => callback_data?.startsWith(`${answer}:`));
  const said =
    result === stoppedResult
      ? "Stopped."
      : accepted === false
        ? "Not now."
        : pressedWith("switch")
          ? "Switched."
          : pressedWith("search")
            ? "Searching with Parallel."
            : "Connected.";

  return `${sent.text}\n\n${said}`;
};

export const pressed = (data: string | undefined) => {
  const [, answer, id] = /^(no|switch|search):(\d+)$/.exec(data ?? "") ?? [];

  return answer === undefined || id === undefined
    ? null
    : {
        answer:
          answer === "no"
            ? ("decline" as const)
            : answer === "search"
              ? ("search" as const)
              : ("switch" as const),
        askId: Number(id),
      };
};

const about = (now: number, time: number) => {
  const minutes = Math.max(1, Math.round((time - now) / 60_000));
  const hours = Math.round(minutes / 60);
  const days = Math.round(hours / 24);

  return minutes < 90
    ? `about ${minutes} ${minutes === 1 ? "minute" : "minutes"}`
    : hours < 36
      ? `about ${hours} hours`
      : `about ${days} days`;
};

export const failureNotice = (
  why: Why | null,
  chatId: number,
  origin: string,
  now: number,
  pageLinked: "button" | "text" = "button",
): Card => {
  const words = failureWords(why, {
    resets: (time) => `in ${about(now, time)}`,
    waits: (time) => about(now, time),
  });

  if (words.reconnect !== null) {
    const { label } = words.reconnect;
    const asked = `⚠️ ${escape(words.said)} ${escape(label)} on Lumkin's page, then send a message to carry on`;

    return pageLinked === "button"
      ? {
          chat_id: chatId,
          text: `${asked}.`,
          parse_mode: "HTML",
          reply_markup: { inline_keyboard: [[{ text: label, url: origin }]] },
        }
      : {
          chat_id: chatId,
          text: `${asked}:\n\n<code>${escape(origin)}</code>`,
          parse_mode: "HTML",
        };
  }
  const said = [why === null ? null : "Lumkin couldn't reply.", words.said, words.next]
    .filter((part) => part !== null)
    .join(" ");

  return {
    chat_id: chatId,
    text: [`⚠️ ${escape(said)}`, ...(words.detail === null ? [] : [escape(words.detail)])].join(
      "\n\n",
    ),
    parse_mode: "HTML",
  };
};
