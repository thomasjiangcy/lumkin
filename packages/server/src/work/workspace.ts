import { join, posix, resolve } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect } from "effect";

import { Environment } from "#environment/environment.ts";
import { local } from "#environment/local.ts";
import { onlyInFolder } from "#environment/only-in-folder.ts";
import { Member } from "#member/member.ts";
import { askGitHub } from "./asking-github.ts";
import { insideFolder, type Place, WorkVms } from "./vms.ts";

export const placeOf = (id: string): Effect.Effect<Place, never, Member> =>
  Effect.map(Member, ({ folder }) => ({ id, folder: join(resolve(folder), "work", id) }));

export const workspaceOf = Effect.fn("work.workspaceOf")(function* (id: string) {
  const { exec } = yield* WorkVms;
  const place = yield* placeOf(id);

  yield* askGitHub(id, place.folder);
  const files = yield* onlyInFolder(yield* Effect.orDie(local(place.folder)), {
    what: "this piece of work",
    writes: true,
    always: "",
  });
  const onHost = (path: string) => {
    const inside = posix.relative(insideFolder, posix.resolve(insideFolder, path));

    return join(place.folder, inside);
  };

  return Environment.of({
    cwd: insideFolder,
    readFile: (path, part) => files.readFile(onHost(path), part),
    sizeOf: (path) => files.sizeOf(onHost(path)),
    writeFile: (path, contents) => files.writeFile(onHost(path), contents),
    exec: (command, options) => exec(place, command, options),
  });
}, Effect.provide(NodeServices.layer));
