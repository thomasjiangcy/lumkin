import { Effect } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { MemberApi } from "@lumkin/api";
import { BucketUnusable } from "@lumkin/api/connections/file-store.ts";
import { hasBackup } from "#backups/in-bucket.ts";
import { isOperator } from "#control/members.ts";
import { movingTo, onServer, type Place } from "#files/kept.ts";
import { Places } from "#files/places.ts";
import { deleteOldFiles, fileStoreStatus } from "#files/status.ts";
import { cannotUse, tryBucket } from "#files/trying.ts";
import { nowConnected } from "#thread/answers.ts";

const onlyOperator = Effect.gen(function* () {
  if (!(yield* Effect.orDie(isOperator))) {
    return yield* new HttpApiError.Forbidden();
  }
});

const moveTo = Effect.fnUntraced(function* (place: Place) {
  const { update } = yield* Places;

  if (!(yield* update((kept) => movingTo(kept, place)))) {
    return yield* new HttpApiError.Conflict();
  }
});

const useBucket = Effect.fn("files.useBucket")(
  function* (access: Parameters<typeof tryBucket>[0]) {
    const { kept, keep, isAt, leave, rekey, forget } = yield* Places;
    const bucket = yield* tryBucket(access);
    const now = yield* kept;
    const known = now.step === "kept" ? [now.place] : [now.place, now.old];

    for (const place of known) {
      if (place.kind === "bucket" && (yield* isAt(place.id, bucket))) {
        yield* rekey(place.id, bucket);
        if (place !== now.place) {
          return yield* moveTo(place);
        }
        return yield* now.step === "kept"
          ? Effect.orDie(
              nowConnected(
                { kind: "files", did: "changed-key" },
                "The owner gave you a new key for the bucket files are kept in.",
              ),
            )
          : Effect.void;
      }
    }
    if (now.step !== "kept") {
      return yield* new HttpApiError.Conflict();
    }
    if (yield* hasBackup(bucket)) {
      return yield* new BucketUnusable({ why: "has-backup" });
    }
    const place = yield* keep(bucket);

    yield* moveTo(place).pipe(
      Effect.tapError(() =>
        place.kind === "bucket"
          ? Effect.andThen(Effect.ignore(leave(place.id)), forget(place.id))
          : Effect.void,
      ),
    );
  },
  Effect.catchTags({
    BucketRefused: (error) => Effect.fail(cannotUse(error)),
    BucketUnreachable: (error) => Effect.fail(cannotUse(error)),
  }),
  Effect.catchTag("CannotUse", ({ why }) => Effect.fail(new BucketUnusable({ why }))),
  Effect.provide(FetchHttpClient.layer),
);

export const FileStoreHandlers = HttpApiBuilder.group(MemberApi, "fileStore", (handlers) =>
  handlers
    .handle("status", () => Effect.andThen(onlyOperator, fileStoreStatus))
    .handle("useBucket", ({ payload }) =>
      onlyOperator.pipe(Effect.andThen(useBucket(payload)), Effect.andThen(fileStoreStatus)),
    )
    .handle("useServer", () =>
      onlyOperator.pipe(Effect.andThen(moveTo(onServer)), Effect.andThen(fileStoreStatus)),
    )
    .handle("deleteOld", () =>
      Effect.gen(function* () {
        yield* onlyOperator;
        if (!(yield* deleteOldFiles)) {
          return yield* new HttpApiError.Conflict();
        }
        return yield* fileStoreStatus;
      }),
    ),
);
