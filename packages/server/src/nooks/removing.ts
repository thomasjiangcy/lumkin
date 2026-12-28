import { Duration, Effect, FileSystem, Layer } from "effect";

import { memberIds } from "#control/members.ts";
import { dataDirectory } from "#data-directory.ts";
import { memberFolder } from "#member/member.ts";
import { nookFolder, NookDatabases } from "./databases.ts";
import { draftIn } from "./draft.ts";
import { forgetNook, nooksToRemove } from "./nooks.ts";

const every = Duration.days(1);

export const removeDeletedNooks = Effect.fn("nooks.removeDeleted")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const databases = yield* NookDatabases;
  const data = yield* dataDirectory;
  const people = yield* memberIds;

  for (const id of yield* nooksToRemove) {
    yield* databases.close(id);
    yield* fs.remove(yield* nookFolder(id), { recursive: true, force: true });
    yield* Effect.forEach(people, (person) =>
      fs.remove(draftIn(memberFolder(data, person), id), { recursive: true, force: true }),
    );
    yield* forgetNook(id);
  }
});

export const RemoveDeletedNooks = Layer.effectDiscard(
  removeDeletedNooks().pipe(
    Effect.catchCause((cause) => Effect.logWarning("Couldn't remove deleted nooks", cause)),
    Effect.andThen(Effect.sleep(every)),
    Effect.forever,
    Effect.forkScoped,
  ),
);
