import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { makeTool, text, ToolFailed } from "./tool.ts";

const reactions = ["👍", "❤️", "🎉", "🙏", "👏", "😁", "😢", "🔥", "👌", "👀"] as const;

export const react = makeTool({
  name: "thread__react",
  description:
    "Reacts to a message with an emoji, as people do in chat apps. Use it instead of a reply when words would add nothing, such as after thanks or good news. It ends your turn, so don't use it when something still needs an answer.",
  parameters: Schema.Struct({
    messageId: Schema.Int.annotate({ description: "The id in the message's <message> tag." }),
    reaction: Schema.Literals(reactions),
  }),
  replay: "safe",
  endsTurn: true,
  run: ({ messageId, reaction }, { threadId }) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [message] = yield* Effect.orDie(sql<{ readonly to: string }>`
        select data ->> 'queueId' as "to" from events
        where seq = ${messageId} and thread_id = ${threadId} and type = 'input'
          and data ->> 'automationId' is null
      `);

      return message === undefined
        ? yield* new ToolFailed({ message: `There's no message ${messageId} here.` })
        : { content: text(`Reacted ${reaction}.`), reacted: { to: message.to, reaction } };
    }),
});
