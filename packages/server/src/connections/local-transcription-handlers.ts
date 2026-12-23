import { Effect } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import type { LocalTranscriptionStatus } from "@lumkin/api/connections/local-transcription.ts";
import { isOperator } from "#control/members.ts";
import { setShared } from "#control/settings.ts";
import type { Download } from "#downloads.ts";
import { Member } from "#member/member.ts";
import { transcribingLocally } from "#thread/answers.ts";
import { TranscriptionProblem } from "#transcription/problem.ts";
import { TranscriptionModels } from "#transcription/local/models.ts";

const onlyOperator = Effect.gen(function* () {
  if (!(yield* Effect.orDie(isOperator))) {
    return yield* new HttpApiError.Forbidden();
  }
});

const statusOf = (download: Download, fits: boolean): typeof LocalTranscriptionStatus.Type => {
  switch (download._tag) {
    case "Absent":
      return { _tag: fits ? "Absent" : "DoesNotFit" };
    case "Failed":
      return { _tag: fits ? "DownloadFailed" : "DoesNotFit" };
    case "Downloading":
      return download;
    case "Ready":
      return { _tag: "Ready" };
  }
};

export const LocalTranscriptionHandlers = HttpApiBuilder.group(
  MemberApi,
  "localTranscription",
  Effect.fn(function* (handlers) {
    const { id } = yield* Member;
    const { state, fits, start, ended, cancel } = yield* TranscriptionModels;
    const { became } = yield* TranscriptionProblem;
    const scope = yield* Effect.scope;

    const status = Effect.zipWith(state, fits, statusOf);
    const use = Effect.gen(function* () {
      yield* setShared("transcription.provider", "local");
      yield* became(null);
      yield* transcribingLocally();
    }).pipe(Effect.orDie);

    return handlers
      .handle("status", () => Effect.andThen(onlyOperator, status))
      .handle("choose", () =>
        Effect.gen(function* () {
          yield* onlyOperator;
          const now = yield* status;

          if (now._tag === "Ready") {
            yield* use;
          }
          if (now._tag !== "Absent" && now._tag !== "DownloadFailed") {
            return now;
          }
          const started = statusOf(yield* start(id), true);

          yield* ended.pipe(
            Effect.flatMap(({ _tag }) => (_tag === "Ready" ? use : Effect.void)),
            Effect.forkIn(scope),
          );

          return started;
        }),
      )
      .handle("cancel", () => Effect.andThen(onlyOperator, cancel(id)));
  }),
);
