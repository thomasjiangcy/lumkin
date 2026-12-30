import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { Effect, Option, Schema } from "effect";

const Progress = Schema.Struct({
  since: Schema.Int,
  safeUpTo: Schema.NullOr(Schema.Int),
  tidiedAt: Schema.NullOr(Schema.Int),
  checkedAt: Schema.NullOr(Schema.Int),
  damaged: Schema.Boolean,
});

export type Progress = typeof Progress.Type;

const Saved = Schema.fromJsonString(Progress);

const notStarted = (since: number): Progress => ({
  since,
  safeUpTo: null,
  tidiedAt: null,
  checkedAt: null,
  damaged: false,
});

const fileIn = (folder: string) => join(folder, "progress.json");

export const readProgress = (folder: string, since: number) =>
  Effect.promise(() => readFile(fileIn(folder), "utf8").catch(() => "")).pipe(
    Effect.map(Schema.decodeUnknownOption(Saved)),
    Effect.map(Option.filter((saved) => saved.since === since)),
    Effect.map(Option.getOrElse(() => notStarted(since))),
  );

export const saveProgress = Effect.fnUntraced(function* (folder: string, progress: Progress) {
  const text = yield* Effect.orDie(Schema.encodeEffect(Saved)(progress));

  yield* Effect.promise(async () => {
    await writeFile(`${fileIn(folder)}.partial`, text, { mode: 0o600 });
    await rename(`${fileIn(folder)}.partial`, fileIn(folder));
  });
});
