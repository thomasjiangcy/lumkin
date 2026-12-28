import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { ConfigProvider, Effect, Layer, type Schema } from "effect";

import { operatorId } from "#control/members.ts";
import { Database } from "#database/database.ts";
import { callNook } from "#nooks/calls.ts";
import type { Files } from "#nooks/check.ts";
import { NookDatabases } from "#nooks/databases.ts";
import { addNook } from "#nooks/nooks.ts";
import { NookProcesses } from "#nooks/processes.ts";
import { publishNook } from "#nooks/publishing.ts";
import { inNewDataDirectory, Owner } from "../new-database.ts";
import { offer, things } from "./sample-nook.ts";

const Nooks = Layer.mergeAll(NookDatabases.layer, NookProcesses.layer).pipe(
  Layer.provideMerge(Database),
  Layer.provideMerge(Owner),
);

export const Publishing = inNewDataDirectory(Nooks).pipe(Layer.provideMerge(NodeFileSystem.layer));

export const publishingIn = (directory: string) =>
  Nooks.pipe(
    Layer.provideMerge(
      ConfigProvider.layerAdd(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: directory }), {
        asPrimary: true,
      }),
    ),
    Layer.provideMerge(NodeFileSystem.layer),
  );

export const asOwner = (id: string, ownerId: string) => (name: string, input: Schema.Json) =>
  Effect.map(callNook(id, name, input, { id: ownerId, through: "page" }), (json) =>
    JSON.parse(json),
  );

export const startThings = Effect.gen(function* () {
  const ownerId = yield* operatorId;
  const id = yield* addNook({
    ownerId,
    name: "Things",
    identifier: "things",
    about: "Things to do",
    scene: "ticking",
  });
  const first = yield* publishNook(id, ownerId, {
    files: things,
    basedOn: undefined,
    summary: "Made it",
    offer,
    threadId: null,
  });

  return { id, ownerId, first, call: asOwner(id, ownerId) };
});

export const withColumn = (files: Files, column: string): Files => ({
  ...files,
  "migrations/0002.sql": `alter table items add column ${column} text;\n`,
  "functions.ts": (files["functions.ts"] ?? "").replace(
    "note, added_on",
    `note, ${column}, added_on`,
  ),
  "notes.md": `${files["notes.md"] ?? ""}Has a ${column} now.\n`,
});
