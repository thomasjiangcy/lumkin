import { Effect, Option, Redacted } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { MemberApi } from "@lumkin/api";
import { BucketUnusable } from "@lumkin/api/connections/file-store.ts";
import { Backups } from "#backups/backups.ts";
import { backupsStatus } from "#backups/status.ts";
import { isOperator } from "#control/members.ts";
import type { Bucket } from "#files/s3.ts";
import { Places } from "#files/places.ts";
import { cannotUse, tryBucket } from "#files/trying.ts";
import { nowConnected } from "#thread/answers.ts";

const onlyOperator = Effect.gen(function* () {
  if (!(yield* Effect.orDie(isOperator))) {
    return yield* new HttpApiError.Forbidden();
  }
});

const hasFiles = Effect.fnUntraced(function* (bucket: Bucket) {
  const { kept, isAt } = yield* Places;
  const now = yield* kept;
  const places = now.step === "kept" ? [now.place] : [now.place, now.old];

  for (const place of places) {
    if (place.kind === "bucket" && (yield* isAt(place.id, bucket))) {
      return true;
    }
  }
  return false;
});

const connect = Effect.fn("backups.useBucket")(
  function* (access: Parameters<typeof tryBucket>[0]) {
    const backups = yield* Backups;
    const bucket = yield* tryBucket(access);

    if (yield* hasFiles(bucket)) {
      return yield* new BucketUnusable({ why: "has-files" });
    }
    yield* backups.connect(bucket);
  },
  Effect.catchTags({
    BucketRefused: (error) => Effect.fail(cannotUse(error)),
    BucketUnreachable: (error) => Effect.fail(cannotUse(error)),
  }),
  Effect.catchTags({
    CannotUse: ({ why }) => new BucketUnusable({ why }),
    BucketHasBackup: () => new BucketUnusable({ why: "has-backup" }),
    ResticFailed: () => new BucketUnusable({ why: "other" }),
    ResticMissing: () => new BucketUnusable({ why: "other" }),
  }),
  Effect.provide(FetchHttpClient.layer),
);

const codeSaved = Effect.fn("backups.codeWasSaved")(function* (id: string) {
  const saved = yield* (yield* Backups).codeSaved(id);

  if (Option.isNone(saved)) {
    return yield* new HttpApiError.Conflict();
  }
  yield* Effect.orDie(
    saved.value.changed
      ? nowConnected(
          { kind: "backups", did: "changed" },
          "The owner changed the bucket or key their backups use, and saved the new recovery code. The old code won't work anymore. Backups carry on with it from now on.",
        )
      : nowConnected(
          { kind: "backups", did: "turned-on" },
          "The owner saved their recovery code, and the first backup is under way. Nothing is backed up until it's finished, which can take a while. They get a message by itself when it has, so don't offer to check.",
        ),
  );
});

export const BackupHandlers = HttpApiBuilder.group(MemberApi, "backups", (handlers) =>
  handlers
    .handle("status", () => Effect.andThen(onlyOperator, backupsStatus))
    .handle("connect", ({ payload }) =>
      onlyOperator.pipe(Effect.andThen(connect(payload)), Effect.andThen(backupsStatus)),
    )
    .handle("code", () =>
      Effect.gen(function* () {
        yield* onlyOperator;
        const code = yield* (yield* Backups).code;

        return Option.isNone(code)
          ? yield* new HttpApiError.Conflict()
          : { code: Redacted.value(code.value) };
      }),
    )
    .handle("codeSaved", ({ payload }) =>
      onlyOperator.pipe(Effect.andThen(codeSaved(payload.id)), Effect.andThen(backupsStatus)),
    ),
);
