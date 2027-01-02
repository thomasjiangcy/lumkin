import { Effect, type Schema } from "effect";
import { LanguageModel, Prompt } from "effect/ai";

import type { AnswersFrom } from "./providers/source.ts";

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

export const askSmall = <A, E, R>(
  { small, layer }: { readonly small: AnswersFrom; readonly layer: AnswersFrom },
  question: Effect.Effect<A, E, R>,
) =>
  question.pipe(
    Effect.provide(small),
    Effect.catch(() =>
      Effect.logWarning("The small model couldn't answer, so the usual one is asked").pipe(
        Effect.andThen(Effect.provide(question, layer)),
      ),
    ),
  );
