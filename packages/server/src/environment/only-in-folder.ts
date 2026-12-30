import { Effect, FileSystem, Path, Stream } from "effect";

import { Environment, ExecError, FileError } from "./environment.ts";

export const onlyInFolder = Effect.fnUntraced(function* (
  environment: typeof Environment.Service,
  {
    what,
    writes,
    always,
  }: { readonly what: string; readonly writes: boolean; readonly always: string },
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

  const inside = Effect.fnUntraced(function* (file: string, can: "read" | "write") {
    const target = yield* reallyAt(path.resolve(environment.cwd, file));

    if (!target.startsWith(folder + path.sep)) {
      return yield* refuse(
        file,
        `${file} is outside ${what}, the only place you can ${can} here. Use a path like page.tsx.`,
      );
    }
  });

  return Environment.of({
    ...environment,
    readFile: (file, part) =>
      Stream.unwrap(Effect.as(inside(file, "read"), environment.readFile(file, part))),
    sizeOf: (file) => Effect.andThen(inside(file, "read"), environment.sizeOf(file)),
    writeFile: (file, contents) =>
      !writes && !path.resolve(folder, file).startsWith(path.join(folder, always) + path.sep)
        ? refuse(file, `You're not working on ${what} now, so you can't write to it.`)
        : Effect.andThen(inside(file, "write"), environment.writeFile(file, contents)),
    exec: () => Stream.fail(new ExecError({ message: "Commands can't run here." })),
  });
});
