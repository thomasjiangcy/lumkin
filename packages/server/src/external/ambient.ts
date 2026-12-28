import { Effect, Option, Schema } from "effect";

import { ask, askSmall } from "#model/ask.ts";
import { CurrentThread } from "#model/model.ts";
import { Models } from "#model/models.ts";
import { jsonLines } from "#prompt/json-lines.ts";

export type Said = {
  readonly from: string;
  readonly replying_to?: string;
  readonly text: string;
};

const Decision = Schema.Struct({ answer: Schema.Literals(["yes", "no"]) });

const longestBefore = 700;
const decidesWithin = "20 seconds";

export const ambientInstructions = `Lumkin is an assistant in a group chat with people who also talk to each other there. You decide whether Lumkin should answer the newest messages. Work out who they're for from what came before.

Answer yes if they're for Lumkin. Take someone who was just talking with Lumkin as still talking with Lumkin, whether they ask more, change their mind, give it something it asked for or send it something to look at, unless they've turned to someone else. A question or request that isn't put to anyone in the group, and that an assistant could take on, is for Lumkin too. So is anything about how Lumkin should behave here, like asking it to be quiet or to answer less.

Answer no if people are talking to each other: asking, answering or teasing one another, or sharing plans and news. Answer no if nothing needs an answer, such as thanks, a joke or a reaction. If it could just as well be for someone else in the group, answer no.`;

export const ambientMessage = (before: ReadonlyArray<Said>, newest: ReadonlyArray<Said>) =>
  `# The latest messages, oldest first

${jsonLines(before.map((said) => ({ ...said, text: said.text.slice(0, longestBefore) })))}

# The newest messages

${jsonLines(newest)}`;

export const isForLumkin = Effect.fn("ambient.isForLumkin")(function* (
  externalThreadId: string,
  before: ReadonlyArray<Said>,
  newest: ReadonlyArray<Said>,
) {
  const model = yield* Effect.flatMap(Models, ({ current }) => current);

  if (Option.isNone(model)) {
    return false;
  }
  const forLumkin = yield* askSmall(
    model.value,
    ask("decision", ambientInstructions, ambientMessage(before, newest), Decision),
  ).pipe(
    Effect.provideService(CurrentThread, `ambient:${externalThreadId}`),
    Effect.timeout(decidesWithin),
    Effect.map(({ answer }) => answer === "yes"),
    Effect.catch((error) =>
      Effect.as(
        Effect.logWarning(`Couldn't tell whether a message was for Lumkin: ${error._tag}`),
        false,
      ),
    ),
  );
  yield* Effect.annotateCurrentSpan({ "ambient.for_lumkin": forLumkin });

  return forLumkin;
});
