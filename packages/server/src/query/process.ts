import { Effect, Schema, Stdio, Stream } from "effect";

import { answer, Answer, Question } from "./answer.ts";
import { watched } from "./sqlite-memory-workaround.ts";

const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(Question));
const encode = Schema.encodeSync(Schema.fromJsonString(Answer));

const mostMemory = 384_000_000;

export const answerFromStdin = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  const question = yield* Effect.flatMap(Stream.mkString(Stream.decodeText(stdio.stdin)), decode);
  const seconds = question.within / 1000;
  const answered = yield* Effect.promise(() =>
    watched(
      {
        bytes: mostMemory,
        milliseconds: question.within,
        tooMuchMemory: encode({
          ok: false,
          message: "It used too much memory, so it was stopped. Ask for less at once.",
        }),
        tooSlow: encode({
          ok: false,
          message: `It took longer than ${seconds} seconds, so it was stopped. Ask for less at once.`,
        }),
      },
      () => encode(answer(question)),
    ),
  );

  yield* Stream.run(Stream.make(`${answered}\n`), stdio.stdout());
});
