import { Effect, Option } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { ownersLanguage } from "#words.ts";
import { ReleaseNotices } from "./notices.ts";
import { answerRelease, operatorsNotice } from "./operator.ts";

const answered = (version: string, answer: "update" | "skip") =>
  answerRelease(version, answer).pipe(
    Effect.orDie,
    Effect.flatMap((open) => (open ? Effect.void : new HttpApiError.NotFound())),
    Effect.uninterruptible,
  );

export const ReleaseHandlers = HttpApiBuilder.group(MemberApi, "release", (handlers) =>
  handlers
    .handle("read", () =>
      Effect.gen(function* () {
        const { running } = yield* ReleaseNotices;
        const language = yield* ownersLanguage;

        return Option.match(yield* operatorsNotice, {
          onNone: () => null,
          onSome: ({ news, ...notice }) => ({ ...notice, running, news: news[language] }),
        });
      }).pipe(Effect.orDie),
    )
    .handle("update", ({ params }) => answered(params.version, "update"))
    .handle("skip", ({ params }) => answered(params.version, "skip")),
);
