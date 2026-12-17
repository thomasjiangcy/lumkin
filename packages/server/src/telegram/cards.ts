import { Schema } from "effect";

import {
  Capability,
  capabilityWords,
  declinedResult,
  type ModelSwitch,
  notSwitchedResult,
  switchQuestion,
} from "@lumkin/api";
import { stoppedResult } from "@lumkin/api/events.ts";

import type { Card } from "#connections/telegram.ts";

export interface Asked {
  readonly id: number;
  readonly capability: typeof Capability.Type;
  readonly switching: typeof ModelSwitch.Type | null;
}

export const cardFor = (ask: Asked, chatId: number, origin: string): Card => {
  const notNow = { text: "Not now", callback_data: `no:${ask.id}` };

  return ask.switching === null
    ? {
        chat_id: chatId,
        text: `I need ${capabilityWords[ask.capability]} for this. You set it up on Lumkin's page.`,
        reply_markup: {
          inline_keyboard: [[notNow, { text: "Set it up", url: `${origin}/asks/${ask.id}` }]],
        },
      }
    : {
        chat_id: chatId,
        text: `${switchQuestion(ask.switching)} It applies from your next message, in every thread.`,
        reply_markup: {
          inline_keyboard: [[notNow, { text: "Switch", callback_data: `switch:${ask.id}` }]],
        },
      };
};

export const withLinkInText = (card: Card): Card => {
  const buttons = card.reply_markup.inline_keyboard.flat();
  const links = buttons.flatMap((button) => ("url" in button ? [button.url] : []));

  return {
    ...card,
    text: [card.text, ...links].join("\n\n"),
    reply_markup: { inline_keyboard: [buttons.filter((button) => !("url" in button))] },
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

const declined = new Set([notSwitchedResult, ...Capability.literals.map(declinedResult)]);

export const closedText = (payload: string, result: string | null) => {
  const sent = Schema.decodeUnknownSync(Sent)(payload);
  const switching = sent.reply_markup.inline_keyboard
    .flat()
    .some(({ callback_data }) => callback_data?.startsWith("switch:"));
  const said =
    result === stoppedResult
      ? "Stopped."
      : result !== null && declined.has(result)
        ? "Not now."
        : switching
          ? "Switched."
          : "Connected.";

  return `${sent.text}\n\n${said}`;
};

export const pressed = (data: string | undefined) => {
  const [, answer, id] = /^(no|switch):(\d+)$/.exec(data ?? "") ?? [];

  return answer === undefined || id === undefined
    ? null
    : { answer: answer === "no" ? ("decline" as const) : ("switch" as const), askId: Number(id) };
};
