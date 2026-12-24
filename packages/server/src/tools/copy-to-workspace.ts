import { Effect } from "effect";

import type { StoredFile } from "@lumkin/api/content.ts";
import { Environment } from "#environment/environment.ts";
import { FileStore } from "#files/store.ts";
import { workspacePath } from "#files/workspace-path.ts";

export type Copied = { readonly path: string } | { readonly problem: string };

export const copyToWorkspace = Effect.fn("files.copyToWorkspace")(function* (
  file: typeof StoredFile.Type,
) {
  const environment = yield* Environment;
  const store = yield* FileStore;
  const path = workspacePath(file);

  return yield* environment.writeFile(path, store.get(file.hash)).pipe(
    Effect.as<Copied>({ path }),
    Effect.catchTag("FileError", (error) =>
      Effect.as(
        Effect.logWarning("Couldn't copy a fetched file to the workspace", {
          hash: file.hash,
          error,
        }),
        {
          problem:
            error.reason === "NoRoom"
              ? "It isn't in the workspace: there isn't enough room for it there."
              : "It isn't in the workspace: it couldn't be copied there.",
        } satisfies Copied,
      ),
    ),
  );
});

export const whereItIs = (copied: Copied) =>
  "path" in copied ? `It's at ${copied.path}.` : copied.problem;
