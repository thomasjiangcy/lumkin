import { Effect, type Schema } from "effect";
import { LanguageModel, Prompt } from "effect/ai";

const answersWithin = "5 minutes";

export const ask = <const Answer extends Schema.Codec<object, Schema.JsonObject>>(
  objectName: string,
  instructions: string,
  message: string,
  schema: Answer,
) =>
  LanguageModel.generateObject({
    prompt: Prompt.make([
      { role: "system", content: instructions },
      { role: "user", content: message },
    ]),
    schema,
    objectName,
  }).pipe(
    Effect.timeout(answersWithin),
    Effect.map(({ value }) => value),
  );
