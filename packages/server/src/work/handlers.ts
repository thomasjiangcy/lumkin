import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

import { Effect, Option } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import { SqlClient } from "effect/sql";

import { MemberApi } from "@lumkin/api";
import { NotOpened, NotStarted } from "@lumkin/api/work.ts";
import { Environment, readAll } from "#environment/environment.ts";
import { Models } from "#model/models.ts";
import { Updates } from "#updates.ts";
import { workIn } from "./changes.ts";
import { GitHub } from "./github.ts";
import { openPullRequest } from "./pull-request.ts";
import { allPieces, goBack, historyOf, isPiece, readPiece, say, startPiece } from "./pieces.ts";
import { WorkVms } from "./vms.ts";
import { placeOf, workspaceOf } from "./workspace.ts";

const mostFiles = 2000;
const largestFile = 500_000;
const leftOut = new Set([".git", "node_modules", ".venv", "target", "dist", ".cache"]);

const notFound = () => Effect.fail(new HttpApiError.NotFound());

const piece = (id: string) =>
  Effect.flatMap(Effect.orDie(isPiece(id)), (is) => (is ? Effect.void : notFound()));

const filesUnder = async (folder: string) => {
  const paths: Array<string> = [];
  const folders = [""];

  while (folders.length > 0 && paths.length <= mostFiles) {
    const at = folders.shift() ?? "";
    const entries = await readdir(join(folder, at), { withFileTypes: true }).catch(
      (): Array<Dirent> => [],
    );

    for (const entry of entries.toSorted((a, b) => a.name.localeCompare(b.name))) {
      const path = join(at, entry.name);

      if (entry.isDirectory() && !leftOut.has(entry.name)) {
        folders.push(path);
      } else if (entry.isFile()) {
        paths.push(path);
      }
    }
  }
  return {
    paths: paths.slice(0, mostFiles).toSorted((a, b) => a.localeCompare(b)),
    more: paths.length > mostFiles,
  };
};

export const WorkHandlers = HttpApiBuilder.group(MemberApi, "work", (handlers) =>
  handlers
    .handle("list", () =>
      Effect.gen(function* () {
        const { current } = yield* Models;
        const accounts = yield* Effect.orDie((yield* GitHub).accounts);

        return {
          hasModel: Option.isSome(yield* current),
          github: accounts.length === 0 ? null : { account: accounts.join(", ") },
          pieces: yield* allPieces(),
        };
      }).pipe(Effect.orDie),
    )
    .handle("start", ({ payload: { text, key } }) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const id = yield* sql
          .withTransaction(Effect.tap(startPiece(), (made) => say(made, text, { key })))
          .pipe(Effect.catchTag("KeyUsedElsewhere", ({ threadId }) => Effect.succeed(threadId)));

        return { id };
      }).pipe(Effect.orDie),
    )
    .handle("read", ({ params: { id } }) => Effect.andThen(piece(id), Effect.orDie(readPiece(id))))
    .handle("say", ({ params: { id }, payload: { text, key, spot } }) =>
      Effect.andThen(piece(id), Effect.orDie(say(id, text, { key, spot }))),
    )
    .handle("back", ({ params: { id }, payload: { version } }) =>
      Effect.gen(function* () {
        yield* piece(id);
        if (Option.isNone(yield* Effect.orDie(goBack(id, version)))) {
          return yield* notFound();
        }
      }),
    )
    .handle("open", ({ params: { id } }) =>
      Effect.gen(function* () {
        yield* piece(id);
        const { ran } = yield* Effect.orDie(workIn(id));

        if (ran === null || ran.path === null) {
          return yield* notFound();
        }
        const { open } = yield* WorkVms;

        return {
          address: yield* open(
            yield* placeOf(id),
            { command: ran.command, path: ran.path },
            { again: false },
          ).pipe(Effect.mapError(({ message }) => new NotStarted({ message }))),
        };
      }),
    )
    .handle("openPullRequest", ({ params: { id }, payload: { version } }) =>
      Effect.andThen(
        piece(id),
        openPullRequest(id, version).pipe(
          Effect.catchTags({
            GitHubFailed: ({ message }) => new NotOpened({ message }),
            SqlError: Effect.die,
            SchemaError: Effect.die,
          }),
        ),
      ),
    )
    .handle("disconnectGitHub", () =>
      Effect.gen(function* () {
        const { disconnect } = yield* GitHub;
        const { send } = yield* Updates;

        yield* Effect.orDie(disconnect);
        yield* send({ type: "connections-changed" });
      }),
    )
    .handle("history", ({ params: { id } }) =>
      Effect.andThen(piece(id), Effect.orDie(historyOf(id))),
    )
    .handle("files", ({ params: { id } }) =>
      Effect.gen(function* () {
        yield* piece(id);
        const { folder } = yield* placeOf(id);

        return yield* Effect.promise(() => filesUnder(folder));
      }),
    )
    .handle("file", ({ params: { id }, query: { path } }) =>
      Effect.gen(function* () {
        yield* piece(id);
        const bytes = yield* readAll(path, { maxBytes: largestFile }).pipe(
          Effect.provideServiceEffect(Environment, workspaceOf(id)),
          Effect.catchTag("FileError", notFound),
        );

        return { text: new TextDecoder().decode(bytes) };
      }),
    ),
);
