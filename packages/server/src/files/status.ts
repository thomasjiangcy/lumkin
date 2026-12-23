import { Effect, Ref } from "effect";

import type { FileStoreStatus } from "@lumkin/api/connections/file-store.ts";
import type { FilesKept } from "./kept.ts";
import { Places, type Progress } from "./places.ts";

const statusOf = (kept: FilesKept, progress: Progress): typeof FileStoreStatus.Type => {
  switch (kept.step) {
    case "kept":
      return { _tag: "Kept", place: kept.place };
    case "moving":
      return { _tag: "Moving", place: kept.place, old: kept.old, ...progress };
    case "moved": {
      const { place, old, files, size, lost } = kept;

      return { _tag: "Moved", place, old, files, size, lost };
    }
    case "deleting":
      return { _tag: "Deleting", place: kept.place, old: kept.old };
  }
};

export const fileStoreStatus = Effect.gen(function* () {
  const { kept, progress } = yield* Places;

  return statusOf(yield* kept, yield* Ref.get(progress));
});

export const deleteOldFiles = Effect.gen(function* () {
  const { update } = yield* Places;

  return yield* update((kept) => (kept.step === "moved" ? { ...kept, step: "deleting" } : null));
});
