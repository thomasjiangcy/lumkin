import { Effect, Schema, Stdio, Stream } from "effect";

import { answer, Answer, Question } from "./answer.ts";

const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(Question));
const encode = Schema.encodeEffect(Schema.fromJsonString(Answer));

export const answerFromStdin = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  const question = yield* Effect.flatMap(Stream.mkString(Stream.decodeText(stdio.stdin)), decode);
  const answered = yield* encode(yield* Effect.sync(() => answer(question)));

  yield* Stream.run(Stream.make(answered), stdio.stdout());
});
