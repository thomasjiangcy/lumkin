import { Effect, Schema } from "effect";

import { answersHere } from "#external/answers.ts";
import { askedSaid } from "#external/described.ts";
import { makeTool, noArguments, text, ToolFailed } from "./tool.ts";

const Option = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100));

export const sendPoll = makeTool({
  name: "thread__send_poll",
  description:
    "Sends a poll to the people in this chat, which they answer with a tap. Use it when they need to choose between a few things together. It arrives right away, before the rest of your reply, so don't repeat its options. Votes don't wake you: read them later with thread__read_polls.",
  parameters: Schema.Struct({
    question: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
    options: Schema.Array(Option).check(Schema.isMinLength(2), Schema.isMaxLength(12)),
    several: Schema.optionalKey(Schema.Boolean).annotate({
      description: "Set this to let each person choose more than one option.",
    }),
  }),
  replay: "safe",
  run: ({ question, options, several = false }) => {
    const poll = { question, options, several };

    return new Set(options).size < options.length
      ? new ToolFailed({ message: "Nothing was sent. Two of the options are the same." })
      : Effect.succeed({ content: text(`Sent ${askedSaid({ kind: "poll", ...poll })}.`), poll });
  },
});

export const readPolls = makeTool({
  name: "thread__read_polls",
  description:
    "Reads the latest polls and events in this chat that people have answered, and the polls you sent: who voted for what, and who is going. Use it whenever someone asks how a poll stands or who is coming, since the messages themselves don't show it. In some chat apps you only see votes on polls you sent.",
  parameters: noArguments,
  replay: "safe",
  readOnly: true,
  run: (_, { threadId }) =>
    Effect.map(Effect.orDie(answersHere(threadId)), ({ said, unreadable }) =>
      text(
        [
          ...(said.length === 0 ? ["There are no polls or events with answers here."] : said),
          ...(unreadable === 0
            ? []
            : [`${unreadable} more can't be read: deleted, or the chat app isn't connected.`]),
        ].join("\n\n"),
      ),
    ),
});
