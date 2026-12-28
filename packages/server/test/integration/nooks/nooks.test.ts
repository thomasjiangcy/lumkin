import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Option } from "effect";
import { TestClock } from "effect/testing";

import { Control } from "#control/control.ts";
import { operatorId } from "#control/members.ts";
import { backupsSince } from "#database/backups.ts";
import { dataDirectory } from "#data-directory.ts";
import { memberFolder } from "#member/member.ts";
import { nookFolder, NookDatabases } from "#nooks/databases.ts";
import { draftIn } from "#nooks/draft.ts";
import {
  addNook,
  bringBackNook,
  deletedFor,
  deletedNooksOf,
  deleteNook,
  nookNamed,
  nooksOf,
} from "#nooks/nooks.ts";
import { removeDeletedNooks } from "#nooks/removing.ts";

const Nooks = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped();

  return NookDatabases.layer.pipe(
    Layer.provideMerge(Control.layer),
    Layer.provideMerge(
      ConfigProvider.layerAdd(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: directory }), {
        asPrimary: true,
      }),
    ),
  );
}).pipe(Layer.unwrap, Layer.provideMerge(NodeFileSystem.layer));

const recipes = (ownerId: string) => ({
  ownerId,
  name: "Recipes",
  identifier: "recipes",
  about: "What we cook",
  scene: "cooking",
});

const mei = "00000000-0000-4000-8000-000000000002";

const someoneElse = Effect.gen(function* () {
  const control = yield* Control;

  yield* control`insert into members (id, created_at) values (${mei}, 0)`;

  return mei;
});

it.live("lets two people each have a nook of the same name, but not one person", () =>
  Effect.gen(function* () {
    const me = yield* operatorId;
    const mei = yield* someoneElse;
    const mine = yield* addNook(recipes(me));
    const hers = yield* addNook(recipes(mei));

    expect((yield* nooksOf(me)).map(({ id }) => id)).toEqual([mine]);
    expect((yield* nooksOf(mei)).map(({ id }) => id)).toEqual([hers]);
    expect(Option.map(yield* nookNamed(me, " recipes "), ({ id }) => id)).toEqual(
      Option.some(mine),
    );
    expect(yield* Effect.flip(addNook({ ...recipes(me), name: "RECIPES" }))).toMatchObject({
      why: "There's already a nook called Recipes.",
    });
    expect(yield* Effect.flip(addNook({ ...recipes(me), name: "Cooking" }))).toMatchObject({
      why: expect.stringContaining('already uses the identifier "recipes"'),
    });
  }).pipe(Effect.provide(Nooks)),
);

it.live("takes any name, but only an identifier that works in a script", () =>
  Effect.gen(function* () {
    const me = yield* operatorId;

    yield* addNook({ ...recipes(me), name: "家庭食谱" });

    for (const identifier of ["食谱", "My recipes", "Recipes", "2do", "", "email", "class"]) {
      expect(
        yield* Effect.flip(addNook({ ...recipes(me), name: "Other", identifier })),
      ).toMatchObject({ _tag: "CantNameNook" });
    }
    expect(
      yield* Effect.flip(
        addNook({ ...recipes(me), name: "Other", identifier: "linear" }, new Set(["linear"])),
      ),
    ).toMatchObject({ _tag: "CantNameNook" });
  }).pipe(Effect.provide(Nooks)),
);

it.live("knows a nook by its name however it's capitalised, in any alphabet", () =>
  Effect.gen(function* () {
    const me = yield* operatorId;

    yield* addNook({ ...recipes(me), name: "Рецепты" });
    expect(Option.isSome(yield* nookNamed(me, "рецепты"))).toBe(true);
    expect(
      yield* Effect.flip(addNook({ ...recipes(me), name: "рецепты", identifier: "other" })),
    ).toMatchObject({ why: "There's already a nook called Рецепты." });
  }).pipe(Effect.provide(Nooks)),
);

it.live("keeps a deleted nook for 30 days, and its names are free at once", () =>
  Effect.gen(function* () {
    const { open } = yield* NookDatabases;
    const control = yield* Control;
    const me = yield* operatorId;
    const id = yield* addNook(recipes(me));
    const folder = yield* nookFolder(id);
    const lastDeleted = Effect.flatMap(deletedNooksOf(me), ([last]) => Effect.fromNullishOr(last));

    yield* Effect.scoped(open(id));
    yield* deleteNook(id);
    expect(yield* nooksOf(me)).toEqual([]);
    yield* removeDeletedNooks();
    expect(existsSync(join(folder, "nook.db"))).toBe(true);
    yield* bringBackNook(yield* lastDeleted, new Set());
    expect((yield* nooksOf(me)).map((nook) => nook.id)).toEqual([id]);

    yield* deleteNook(id);
    const deleted = yield* lastDeleted;
    yield* TestClock.adjust("1 millis");
    const another = yield* addNook(recipes(me));
    yield* control`update nooks set changed_at = created_at where id = ${another}`;
    expect(yield* Effect.flip(bringBackNook(deleted, new Set()))).toMatchObject({
      why: "There's already a nook called Recipes.",
    });
    const renamed = { name: "Old recipes", identifier: "oldRecipes" };
    expect(
      yield* Effect.flip(bringBackNook(deleted, new Set(["oldRecipes"]), renamed)),
    ).toMatchObject({ _tag: "CantNameNook" });
    yield* bringBackNook(deleted, new Set(), renamed);
    expect((yield* nooksOf(me)).map(({ name }) => name)).toEqual(["Old recipes", "Recipes"]);

    yield* deleteNook(id);
    yield* TestClock.adjust(deletedFor);
    expect(yield* Effect.flip(bringBackNook(deleted, new Set()))).toMatchObject({
      why: "Recipes can't be brought back anymore.",
    });
    const draft = draftIn(memberFolder(yield* dataDirectory, me), id);
    mkdirSync(draft, { recursive: true });
    yield* removeDeletedNooks();
    expect(existsSync(folder)).toBe(false);
    expect(existsSync(draft)).toBe(false);
    expect((yield* nooksOf(me)).map((nook) => nook.id)).toEqual([another]);
  }).pipe(Effect.provide([Nooks, TestClock.layer()])),
);

it.live("brings every nook up to date as Lumkin starts, even one nobody opens", () =>
  Effect.gen(function* () {
    const id = yield* addNook(recipes(yield* operatorId));
    const file = join(yield* nookFolder(id), "nook.db");

    expect(existsSync(file)).toBe(false);
    yield* Effect.scoped(Layer.build(Layer.fresh(NookDatabases.layer)));
    expect(existsSync(file)).toBe(true);
  }).pipe(Effect.provide(Nooks)),
);

it.live("puts back what Lumkin keeps about a nook after an update, but never its data", () =>
  Effect.gen(function* () {
    const { open } = yield* NookDatabases;
    const id = yield* addNook(recipes(yield* operatorId));
    const folder = yield* nookFolder(id);
    const data = join(folder, "..", "..");

    yield* Effect.scoped(open(id));
    mkdirSync(join(folder, "backups"));
    mkdirSync(join(folder, "data-backups"));
    const fs = yield* FileSystem.FileSystem;
    yield* fs.writeFileString(join(folder, "backups", "20-before-0002_more.db"), "");
    yield* fs.writeFileString(join(folder, "data-backups", "20-before-2.db"), "");

    const found = yield* backupsSince(data, 10);

    expect(found.filter(({ database }) => database.includes("nooks"))).toEqual([
      {
        database: join(data, "nooks", id, "nook.db"),
        backups: [join(data, "nooks", id, "backups", "20-before-0002_more.db")],
      },
    ]);
  }).pipe(Effect.provide(Nooks)),
);

it.live("lets go of a nook that was never published after 30 days", () =>
  Effect.gen(function* () {
    const control = yield* Control;
    const me = yield* operatorId;
    yield* addNook(recipes(me));
    const published = yield* addNook({ ...recipes(me), name: "Plants", identifier: "plants" });

    yield* control`update nooks set changed_at = created_at where id = ${published}`;
    yield* TestClock.adjust(deletedFor);
    yield* removeDeletedNooks();

    expect((yield* nooksOf(me)).map(({ id }) => id)).toEqual([published]);
  }).pipe(Effect.provide(Layer.merge(Nooks, TestClock.layer()))),
);
