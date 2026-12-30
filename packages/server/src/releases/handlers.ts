import { Effect, Option } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { ownersLanguage } from "#words.ts";
import { isOperator } from "#control/members.ts";
import { ReleaseNotices, type Notice } from "./notices.ts";
import { oldestApp } from "./oldest-app.ts";
import { answerRelease, operatorsNotice } from "./operator.ts";

const answered = (version: string, answer: "update" | "skip") =>
  answerRelease(version, answer).pipe(
    Effect.orDie,
    Effect.flatMap((open) => (open ? Effect.void : new HttpApiError.NotFound())),
    Effect.uninterruptible,
  );

const shown = Effect.fnUntraced(function* (notice: Option.Option<Notice>) {
  const { running } = yield* ReleaseNotices;
  const language = yield* ownersLanguage;

  return Option.match(notice, {
    onNone: () => null,
    onSome: ({ news, ...notice }) => ({ ...notice, running, news: news[language] }),
  });
});

export const ReleaseHandlers = HttpApiBuilder.group(MemberApi, "release", (handlers) =>
  handlers
    .handle("read", () => operatorsNotice.pipe(Effect.flatMap(shown), Effect.orDie))
    .handle("version", () =>
      Effect.gen(function* () {
        const { running, latest } = yield* ReleaseNotices;
        const canUpdate = yield* isOperator;
        const release = canUpdate ? yield* Effect.flatMap(latest, shown) : null;

        return { version: running, oldestApp, canUpdate, release };
      }).pipe(Effect.orDie),
    )
    .handle("update", ({ params }) => answered(params.version, "update"))
    .handle("skip", ({ params }) => answered(params.version, "skip")),
);
