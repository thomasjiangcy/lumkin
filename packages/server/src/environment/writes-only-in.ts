import { Effect, FileSystem, Path, Stream } from "effect";

import { Environment, ExecError, FileError } from "./environment.ts";

export const writesOnlyIn = Effect.fnUntraced(function* (
  environment: typeof Environment.Service,
  what: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const reallyAt = (file: string): Effect.Effect<string> =>
    fs
      .realPath(file)
      .pipe(
        Effect.catch(() =>
          path.dirname(file) === file
            ? Effect.succeed(file)
            : Effect.map(reallyAt(path.dirname(file)), (folder) =>
                path.join(folder, path.basename(file)),
              ),
        ),
      );
  const folder = yield* reallyAt(environment.cwd);

  return Environment.of({
    ...environment,
    writeFile: (file, contents) =>
      Effect.flatMap(reallyAt(path.resolve(environment.cwd, file)), (target) =>
        target.startsWith(folder + path.sep)
          ? environment.writeFile(file, contents)
          : Effect.fail(
              new FileError({
                reason: "Other",
                path: file,
                message: `${file} is outside ${what}, the only place you can write here. Use a path like page.tsx.`,
              }),
            ),
      ),
    exec: () => Stream.fail(new ExecError({ message: "Commands can't run here." })),
  });
});
