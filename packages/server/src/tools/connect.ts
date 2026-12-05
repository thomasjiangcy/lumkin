import { Effect, Schema } from "effect";

import { makeTool, NotConnected } from "./tool.ts";

export const connect = makeTool({
  name: "connect",
  description:
    'Asks the owner to connect a service, with a card in the conversation, and waits for them. "google" is Gmail and Calendar, for one Google account at a time: ask again to add another. Once connected, a service is listed in your instructions and used through the codemode tool.',
  parameters: Schema.Struct({ service: Schema.Literals(["google"]) }),
  // Asked again, the owner is asked once.
  replay: "safe",
  run: ({ service }) => Effect.fail(new NotConnected({ capability: service })),
});
