import { Effect, FileSystem, Path, Stream } from "effect";

import { Environment, ExecError, FileError } from "./environment.ts";

export const writesOnlyIn = Effect.fnUntraced(function* (
  environment: typeof Environment.Service,
  { what, now, always }: { readonly what: string; readonly now: boolean; readonly always: string },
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

  const refuse = (file: string, message: string) =>
    Effect.fail(new FileError({ reason: "Other", path: file, message }));

  return Environment.of({
    ...environment,
    writeFile: (file, contents) =>
      !now && !path.resolve(folder, file).startsWith(path.join(folder, always) + path.sep)
        ? refuse(file, `You're not working on ${what} now, so you can't write to it.`)
        : Effect.flatMap(reallyAt(path.resolve(environment.cwd, file)), (target) =>
            target.startsWith(folder + path.sep)
              ? environment.writeFile(file, contents)
              : refuse(
                  file,
                  `${file} is outside ${what}, the only place you can write here. Use a path like page.tsx.`,
                ),
          ),
    exec: () => Stream.fail(new ExecError({ message: "Commands can't run here." })),
  });
});
