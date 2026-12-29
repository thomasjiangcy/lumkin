import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { Data, Effect, FileSystem, Option, Schema } from "effect";

import { flush } from "#disk.ts";

const folders: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "Library/Application Support/Lumkin/node",
  win32: "AppData/Roaming/Lumkin/node",
};

export const identityFile = (home: string) =>
  join(home, folders[process.platform] ?? ".config/lumkin/node", "identity.json");

const file = identityFile(homedir());
const joiningFile = `${file}.joining`;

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

const identityIn = Effect.fnUntraced(function* (from: string) {
  const fs = yield* FileSystem.FileSystem;

  return yield* Schema.decodeEffect(IdentityFile)(yield* fs.readFileString(from));
});

export const readIdentity = Effect.gen(function* () {
  return yield* identityIn(file).pipe(
    Effect.catchIf(
      (error) => error._tag === "PlatformError" && error.reason._tag === "NotFound",
      () => new NotJoined(),
    ),
  );
});

export const knownAs = Effect.fnUntraced(function* (address: string) {
  for (const each of [joiningFile, file]) {
    const identity = yield* Effect.option(identityIn(each));

    if (Option.isSome(identity) && identity.value.address === address) {
      return identity;
    }
  }
  return Option.none<Identity>();
});

export const startJoining = Effect.fnUntraced(function* (identity: Identity) {
  const fs = yield* FileSystem.FileSystem;
  const partial = `${file}.${process.pid}.partial`;

  yield* fs.makeDirectory(dirname(file), { recursive: true, mode: 0o700 });
  yield* fs.writeFileString(partial, yield* Schema.encodeEffect(IdentityFile)(identity), {
    mode: 0o600,
  });
  yield* Effect.promise(() => flush(partial));
  yield* fs.rename(partial, joiningFile);
});

export const giveUpJoining = Effect.flatMap(FileSystem.FileSystem, (fs) =>
  fs.remove(joiningFile, { force: true }),
);

export const finishJoining = Effect.flatMap(FileSystem.FileSystem, (fs) =>
  fs.rename(joiningFile, file),
);

export const isSaved = ({ privateKey }: Identity) =>
  readIdentity.pipe(
    Effect.map((saved) => saved.privateKey === privateKey),
    Effect.orElseSucceed(() => false),
  );

export const forgetIdentity = Effect.flatMap(FileSystem.FileSystem, (fs) => fs.remove(file));
