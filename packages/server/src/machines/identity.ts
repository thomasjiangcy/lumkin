import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { Data, Effect, FileSystem, Schema } from "effect";

const folders: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "Library/Application Support/Lumkin/node",
  win32: "AppData/Roaming/Lumkin/node",
};

export const identityFile = (home: string) =>
  join(home, folders[process.platform] ?? ".config/lumkin/node", "identity.json");

const file = identityFile(homedir());

export const trustFolder = join(dirname(file), "trust");

export const sandboxFolderIn = (home: string) => join(home, ".local/share/lumkin/sandbox");

export const sandboxFolder = sandboxFolderIn(homedir());

const Identity = Schema.Struct({ address: Schema.String, privateKey: Schema.String });

export const IdentityFile = Schema.fromJsonString(Identity);

export type Identity = typeof Identity.Type;

export class NotJoined extends Data.TaggedError("NotJoined") {
  override readonly message =
    "This machine hasn't joined a Lumkin yet. Ask yours to add a machine.";
}

export const readIdentity = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const text = yield* fs.readFileString(file).pipe(
    Effect.catchIf(
      (error) => error.reason._tag === "NotFound",
      () => new NotJoined(),
    ),
  );

  return yield* Schema.decodeEffect(IdentityFile)(text);
});

export const saveIdentity = Effect.fnUntraced(function* (identity: Identity) {
  const fs = yield* FileSystem.FileSystem;
  const partial = `${file}.${process.pid}.partial`;

  yield* fs.makeDirectory(dirname(file), { recursive: true, mode: 0o700 });
  yield* fs.writeFileString(partial, yield* Schema.encodeEffect(IdentityFile)(identity), {
    mode: 0o600,
  });
  yield* fs.rename(partial, file);
});

export const isSaved = ({ privateKey }: Identity) =>
  readIdentity.pipe(
    Effect.map((saved) => saved.privateKey === privateKey),
    Effect.orElseSucceed(() => false),
  );

export const forgetIdentity = Effect.flatMap(FileSystem.FileSystem, (fs) => fs.remove(file));
