import { Effect, type Scope } from "effect";

import type { LocalTranscriptionStatus } from "@lumkin/api/connections/local-transcription.ts";
import { setShared } from "#control/settings.ts";
import type { Download } from "#downloads.ts";
import { Member } from "#member/member.ts";
import { nowConnected } from "#thread/answers.ts";
import { threadsAsking } from "#thread/asks.ts";
import { threadChanged } from "#thread/events.ts";
import { TranscriptionProblem } from "../problem.ts";
import { TranscriptionModels } from "./models.ts";

type Status = typeof LocalTranscriptionStatus.Type;

const statusOf = (download: Download, fits: boolean): Status => {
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

export const localStatus = Effect.flatMap(TranscriptionModels, ({ state, fits }) =>
  Effect.zipWith(state, fits, statusOf),
);

const cardsChanged = Effect.gen(function* () {
  yield* Effect.forEach(yield* threadsAsking("transcription"), threadChanged, { discard: true });
}).pipe(Effect.orDie);

const use = Effect.gen(function* () {
  yield* setShared("transcription.provider", "local");
  yield* Effect.flatMap(TranscriptionProblem, ({ became }) => became(null));
  yield* nowConnected(
    { kind: "transcription" },
    "The owner chose to transcribe audio on this server, for them and anyone they've invited.",
  );
}).pipe(Effect.orDie);

export const chooseLocal = Effect.fn("transcription.chooseLocal")(function* (scope: Scope.Scope) {
  const { start, ended } = yield* TranscriptionModels;
  const { id } = yield* Member;
  const now = yield* localStatus;

  if (now._tag === "Ready") {
    yield* use;
  }
  if (now._tag !== "Absent" && now._tag !== "DownloadFailed") {
    return now;
  }
  const started = statusOf(yield* start(id), true);

  yield* cardsChanged;
  yield* ended.pipe(
    Effect.flatMap(({ _tag }) => (_tag === "Ready" ? use : cardsChanged)),
    Effect.forkIn(scope),
  );

  return started;
});

export const cancelLocal = Effect.fn("transcription.cancelLocal")(function* () {
  const { cancel } = yield* TranscriptionModels;

  yield* cancel(yield* Effect.map(Member, ({ id }) => id));
  yield* cardsChanged;
});
