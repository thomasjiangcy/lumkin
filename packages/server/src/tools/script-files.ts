import { Context, Effect, Option, Ref, Sink, Stream } from "effect";
import type { SqlClient } from "effect/sql";

import { filesPerMessage } from "@lumkin/api";
import type { Content } from "@lumkin/api/content.ts";
import { CallFailed } from "#codemode/run.ts";
import type { Environment } from "#environment/environment.ts";
import { mediaTypeNamed, mediaTypeOf } from "#files/media-type.ts";
import type { FileStore } from "#files/store.ts";
import { upload } from "#files/uploads.ts";
import { copyToWorkspace, whereItIs } from "./copy-to-workspace.ts";

const unknown = new Set(["", "application/octet-stream"]);

const typeOf = (contents: Uint8Array, given: string, name: string) =>
  Option.getOrElse(mediaTypeOf(contents), () =>
    unknown.has(given.toLowerCase()) ? mediaTypeNamed(name) : given.toLowerCase(),
  );

interface Loaded {
  readonly name: string;
  readonly type: string;
  readonly contents: Stream.Stream<Uint8Array, { readonly message: string }>;
}

const enoughToTell = 16;

const beginning = Sink.reduceWhileArray(
  () => new Uint8Array(),
  (head: Uint8Array) => head.length < enoughToTell,
  (head, chunks: ReadonlyArray<Uint8Array>) => Buffer.concat([head, ...chunks]),
);

const keep = Effect.fnUntraced(
  function* ({ name, type, contents }: Loaded) {
    const stored = yield* contents.pipe(
      Stream.mapError(({ message }) => new CallFailed({ message })),
      Stream.peel(beginning),
      Effect.flatMap(([head, rest]) =>
        upload(Stream.concat(Stream.succeed(head), rest), typeOf(head, type, name)),
      ),
      Effect.scoped,
    );
    const file = { type: "file" as const, ...stored, name };

    return { file, copied: yield* copyToWorkspace(file) };
  },
  (kept, { name }) =>
    Effect.catchTags(kept, {
      UploadTooLarge: () => new CallFailed({ message: `"${name}" is too large for Lumkin.` }),
      FileError: ({ reason }) =>
        new CallFailed({
          message:
            reason === "NoRoom"
              ? `There isn't enough room for "${name}" on the server's disk.`
              : `"${name}" couldn't be saved on the server.`,
        }),
      SqlError: Effect.die,
      SchemaError: Effect.die,
    }),
);

const make = Effect.gen(function* () {
  const count = yield* Ref.make(0);
  const parts = yield* Ref.make<typeof Content.Type>([]);
  const context = yield* Effect.context<Environment | FileStore | SqlClient.SqlClient>();

  return {
    parts: Ref.get(parts),
    add: Effect.fn("codemode.addFile")(function* <E, R>(load: Effect.Effect<Loaded, E, R>) {
      if ((yield* Ref.getAndUpdate(count, (count) => count + 1)) >= filesPerMessage) {
        return yield* new CallFailed({
          message: `One script can get at most ${filesPerMessage} files. Get the rest in another.`,
        });
      }
      const { file, copied } = yield* Effect.flatMap(load, (loaded) =>
        Effect.provideContext(keep(loaded), context),
      );

      yield* Ref.update(parts, (parts) => [
        ...parts,
        { type: "text" as const, text: `"${file.name}": ${whereItIs(copied)}` },
        file,
      ]);

      return { name: file.name, type: file.mediaType, ...copied };
    }),
  };
});

export class ScriptFiles extends Context.Service<ScriptFiles>()("lumkin/ScriptFiles", { make }) {}
