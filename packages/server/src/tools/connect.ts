import { Effect, Schema } from "effect";

import { makeTool, NotConnected } from "./tool.ts";

export const connect = makeTool({
  name: "connect",
  description:
    'Asks the owner to connect a service, with a card in the thread, and waits for them. "google" is Gmail and Calendar, for one Google account at a time: ask again to add another. Once connected, a service is listed in your instructions and used through the codemode tool. "model" is a provider to think with, such as their ChatGPT or Claude plan: once connected, you think with it. To switch to one already connected, change the model.provider setting instead. "telegram" is a Telegram bot of the owner\'s own, which they make with Telegram\'s BotFather, for talking to you on Telegram.',
  parameters: Schema.Struct({ service: Schema.Literals(["google", "model", "telegram"]) }),
  // Asked again, the owner is asked once.
  replay: "safe",
  run: ({ service }) => Effect.fail(new NotConnected({ capability: service })),
});
