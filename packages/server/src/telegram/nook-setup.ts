import { Effect } from "effect";

import type { Words } from "@lumkin/words/en.ts";
import { type Text, worded } from "#external/card.ts";
import type { NookSetup } from "#external/channel.ts";
import { type Bot, Telegram } from "#telegram/telegram.ts";
import { whyOf } from "./failed.ts";

const numbered = (steps: ReadonlyArray<Text>): Text =>
  steps.flatMap((step, index) => [`${index === 0 ? "" : "\n"}${index + 1}. `, ...step]);

export const addressFor = (origin: string) => `${origin}/telegram`;

const stepsFor = (words: Words, username: string) =>
  numbered([
    [words.groupNooksCopy],
    worded((put) =>
      words.groupNooksPickBot({ command: put({ address: "/mybots" }), bot: `@${username}` }),
    ),
    [words.groupNooksEnable],
    [words.groupNooksPaste],
  ]);

export const nookSetupFor = (
  telegram: typeof Telegram.Service,
  { token, username }: Bot,
): NookSetup => ({
  isDone: (origin) =>
    origin.startsWith("https://")
      ? telegram.aboutBot(token).pipe(
          Effect.map(({ miniApp }) => miniApp),
          Effect.mapError(whyOf),
        )
      : Effect.succeed(true),
  steps: (words, origin, askedBy) => ({
    text: [
      askedBy === null ? words.groupNooksNeeds : words.groupNooksNeedsFor({ name: askedBy }),
      "\n\n",
      ...stepsFor(words, username),
    ],
    buttons: [
      [{ text: words.groupNooksCopyAddress, copy: addressFor(origin) }],
      [{ text: words.groupNooksOpenBotFather, url: "https://t.me/BotFather" }],
    ],
  }),
  done: (words) => ({ text: [words.groupNooksHasAddress], buttons: [] }),
});
