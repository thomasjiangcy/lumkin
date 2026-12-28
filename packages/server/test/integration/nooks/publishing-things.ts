import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { ConfigProvider, Effect, Layer, type Schema } from "effect";
import { SqlClient } from "effect/sql";

import { operatorId } from "#control/members.ts";
import { Database } from "#database/database.ts";
import { callNook } from "#nooks/calls.ts";
import { NookBrowser } from "#nooks/browser.ts";
import { NookChanges } from "#nooks/changes.ts";
import type { Files } from "#nooks/check.ts";
import { NookDatabases } from "#nooks/databases.ts";
import { versions } from "#nooks/versions.ts";
import { addNook } from "#nooks/nooks.ts";
import { NookProcesses } from "#nooks/processes.ts";
import { publishNook } from "#nooks/publishing.ts";
import { toListeners } from "#updates.ts";
import type { Home } from "../home.ts";
import { inNewDataDirectory, Owner } from "../new-database.ts";
import { offer, things } from "./sample-nook.ts";

const Nooks = Layer.mergeAll(
  NookChanges.layer,
  NookDatabases.layer,
  NookProcesses.layer,
  toListeners,
).pipe(Layer.provideMerge(Database), Layer.provideMerge(Owner));

export const Publishing = inNewDataDirectory(Nooks).pipe(Layer.provideMerge(NodeFileSystem.layer));

export const Looking = inNewDataDirectory(
  NookBrowser.layerPlaywrights.pipe(Layer.provideMerge(Nooks)),
).pipe(Layer.provideMerge(NodeFileSystem.layer));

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
  Effect.map(callNook(id, name, input, { id: ownerId, through: "page" }), ({ json }) =>
    JSON.parse(json),
  );

export const startThingsCalled = Effect.fnUntraced(function* (name: string, identifier = "things") {
  const ownerId = yield* operatorId;
  const id = yield* addNook({
    ownerId,
    name,
    identifier,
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

export const startThings = startThingsCalled("Things");

export const thingsIn = (home: Home) =>
  Effect.gen(function* () {
    const { id, ownerId, first, call } = yield* startThings;
    yield* call("addItem", { title: "Bread" });
    yield* call("addItem", { title: "Milk" });

    return { id, ownerId, first };
  }).pipe(Effect.provide(publishingIn(home.root)), Effect.scoped);

export const withColumn = (files: Files, column: string): Files => ({
  ...files,
  "migrations/0002.sql": `alter table items add column ${column} text;\n`,
  "functions.ts": (files["functions.ts"] ?? "").replace(
    "note, added_on",
    `note, ${column}, added_on`,
  ),
  "notes.md": `${files["notes.md"] ?? ""}Has a ${column} now.\n`,
});

export const seqs = (id: string) =>
  Effect.gen(function* () {
    const { open } = yield* NookDatabases;

    return (yield* Effect.provideService(versions(), SqlClient.SqlClient, yield* open(id))).map(
      ({ seq, summary, live }) => `${seq} ${summary}${live === 1 ? ", live" : ""}`,
    );
  }).pipe(Effect.scoped);

export const restyled = (basedOn: number) => ({
  files: { ...things, "page.css": ".rows { margin-top: 1rem; }\n" },
  basedOn,
  nothingToAdd: true,
  summary: "Restyled",
  threadId: null,
});

export const withPlaces = (basedOn: number) => ({
  files: withColumn(things, "place"),
  basedOn,
  summary: "Added places",
  threadId: null,
});
