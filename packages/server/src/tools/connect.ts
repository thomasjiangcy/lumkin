import { Effect, Option, Schema } from "effect";

import { GoogleSetup } from "#connections/google-setup.ts";
import { Telegram } from "#connections/telegram.ts";
import { isOperator } from "#control/members.ts";
import { pairedBot } from "#telegram/pairing.ts";
import { AskOwner, makeTool, ToolFailed } from "./tool.ts";

const canSignIn = Effect.gen(function* () {
  const client = yield* Effect.orDie(Effect.flatMap(GoogleSetup, ({ client }) => client));

  if (Option.isNone(client) && !(yield* Effect.orDie(isOperator))) {
    return yield* new ToolFailed({
      message:
        "Google isn't set up here yet. Only the person who runs this Lumkin can set it up, once for everyone.",
    });
  }
});

const canTranscribe = Effect.gen(function* () {
  if (!(yield* Effect.orDie(isOperator))) {
    return yield* new ToolFailed({
      message:
        "Only the person who runs this Lumkin can set up turning audio into text, once for everyone.",
    });
  }
});

const canKeepFiles = Effect.gen(function* () {
  if (!(yield* Effect.orDie(isOperator))) {
    return yield* new ToolFailed({
      message:
        "Only the person who runs this Lumkin can choose where files are kept, for everyone.",
    });
  }
});

const canPair = Effect.gen(function* () {
  if (yield* Effect.orDie(isOperator)) {
    return;
  }
  const paired = yield* pairedBot;

  if (Option.isSome(paired)) {
    return yield* new ToolFailed({
      message: `The owner already talks to you on Telegram, at https://t.me/${paired.value.username}.`,
    });
  }
  const bot = yield* Effect.orDie(Effect.flatMap(Telegram, ({ bot }) => bot));

  if (!Option.exists(bot, ({ refused }) => !refused)) {
    return yield* new ToolFailed({
      message:
        "There's no working Telegram bot here. Only the person who runs this Lumkin can connect one.",
    });
  }
});

export const connect = makeTool({
  name: "settings__connect",
  description:
    'Asks the owner to connect a service, with a card in the thread, and waits for them. "google" is Gmail and Calendar, for one Google account at a time: ask again to add another. Once connected, its calendars are used through the calendar tools, and its email through the codemode tool. "model" is a provider to think with, such as their ChatGPT or Claude plan: once connected, you think with it. To switch to one already connected, change the model.provider setting instead. "search" gives you more web searches than the free ones, through an account of their own: only when they want more. "telegram" is for talking to you on Telegram. "transcription" turns audio into text for the owner and anyone they invited, on this server or through Cloudflare: they choose on the card. "files" is where the files people send are kept: on this server, or in the owner\'s own S3-compatible bucket. The card is also how they see a move under way, move files back, or delete old copies.',
  parameters: Schema.Struct({
    service: Schema.Literals(["google", "model", "search", "telegram", "transcription", "files"]),
  }),
  replay: "safe",
  run: ({ service }) =>
    Effect.gen(function* () {
      if (service === "google") {
        yield* canSignIn;
      }
      if (service === "telegram") {
        yield* canPair;
      }
      if (service === "transcription") {
        yield* canTranscribe;
      }
      if (service === "files") {
        yield* canKeepFiles;
      }
      return yield* new AskOwner({ asking: { kind: service } });
    }),
});
