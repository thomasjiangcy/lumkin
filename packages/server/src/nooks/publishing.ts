import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { Clock, Data, Effect, FileSystem, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { Control } from "#control/control.ts";
import { todayHere } from "./calls.ts";
import { checkNook, type Files, type SampleCall } from "./check.ts";
import { dataCopies, finishRestoring, keepCopy, waitingData } from "./copies.ts";
import { nookData, NookDatabases, nookFolder } from "./databases.ts";
import type { Offer } from "./look.ts";
import { type Migrations, migrationsIn, startsWith } from "./migrating.ts";
import { type AskNook, NookProcesses } from "./processes.ts";
import { runTool } from "./tools.ts";
import { addVersion, filesOfVersion, liveVersion, makeLive, versionWith } from "./versions.ts";

export class CantPublish extends Data.TaggedError("CantPublish")<{
  readonly problems: ReadonlyArray<string>;
}> {}

export class CantGoBack extends Data.TaggedError("CantGoBack")<{ readonly why: string }> {}

const longestNotes = 4000;
const formatted = ["functions.ts", "page.tsx", "page.css"];

const inNook = <A, E, R>(
  id: string,
  work: (folder: string) => Effect.Effect<A, E, R | SqlClient.SqlClient>,
) =>
  Effect.gen(function* () {
    const { open } = yield* NookDatabases;
    const sql = yield* open(id);

    return yield* Effect.provideService(work(yield* nookFolder(id)), SqlClient.SqlClient, sql);
  }).pipe(Effect.scoped);

export const tryNook = Effect.fn("nooks.try")(function* (
  id: string,
  callerId: string,
  draft: {
    readonly files: Files;
    readonly offer?: Offer | undefined;
    readonly calls?: ReadonlyArray<SampleCall>;
  },
) {
  const today = yield* todayHere;

  return yield* inNook(id, (folder) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      return yield* checkNook({
        ...draft,
        published: (version) =>
          filesOfVersion(version).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.orDie,
          ),
        data: { from: join(folder, "data.db"), to: join(folder, "trying.db") },
        callerId,
        today,
      });
    }),
  );
});

const tidied = Effect.fnUntraced(function* (files: Files) {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  const names = formatted.filter((name) => files[name] !== undefined);

  yield* Effect.promise(() =>
    Promise.all(names.map((name) => writeFile(join(folder, name), files[name] ?? ""))),
  );
  yield* runTool("oxfmt", names, folder);
  const written = yield* Effect.promise(() =>
    Promise.all(
      names.map(async (name) => [name, await readFile(join(folder, name), "utf8")] as const),
    ),
  );

  return { ...files, ...Object.fromEntries(written) };
}, Effect.scoped);

const problemsInNotes = (files: Files, before: Files, nothingToAdd: boolean) => {
  const notes = files["notes.md"]?.trim() ?? "";

  if (notes === "") {
    return ["notes.md is missing. Write what was asked for, chosen and turned down."];
  }
  if (notes.length > longestNotes) {
    return [`notes.md is longer than ${longestNotes} characters. Shorten what's old.`];
  }
  return notes === before["notes.md"]?.trim() && !nothingToAdd
    ? ["notes.md is as it was. Add what changed, or say there's nothing to add."]
    : [];
};

const migrationsOfData = Effect.fnUntraced(function* (ask: AskNook) {
  const version = Number(yield* ask({ type: "version-of-data" }));

  return migrationsIn(yield* filesOfVersion(version));
});

const migrateTo = Effect.fnUntraced(function* (
  ask: AskNook,
  migrations: Migrations,
  ran: Migrations,
  version: number,
) {
  if (migrations.length > ran.length) {
    yield* ask({ type: "migrate", migrations: migrations.slice(ran.length), version });
  }
});

const markChanged = Effect.fnUntraced(function* (id: string) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;

  yield* control`update nooks set changed_at = ${now} where id = ${id}`;
});

export const publishNook = Effect.fn("nooks.publish")(function* (
  id: string,
  callerId: string,
  draft: {
    readonly files: Files;
    readonly basedOn: number | undefined;
    readonly summary: string;
    readonly nothingToAdd?: boolean;
    readonly offer?: Offer | undefined;
    readonly threadId: string | null;
  },
) {
  const { using } = yield* NookProcesses;
  const { basedOn, summary, threadId, offer, nothingToAdd = false } = draft;
  const files = yield* tidied(draft.files);

  const refuseIfChanged = Effect.fnUntraced(function* () {
    const live = Option.getOrUndefined(yield* liveVersion());

    if (live?.seq !== basedOn) {
      return yield* new CantPublish({
        problems: ["Someone published another version meanwhile. Start again from that one."],
      });
    }
    return live;
  });

  const before = yield* inNook(id, refuseIfChanged);
  const notes = problemsInNotes(files, before?.files ?? {}, nothingToAdd);

  if (notes.length > 0) {
    return yield* new CantPublish({ problems: notes });
  }
  const { problems, built } = yield* tryNook(id, callerId, { files, offer });

  if (problems.length > 0 || built === undefined) {
    return yield* new CantPublish({ problems });
  }
  const { program, functions, page } = built;
  const data = yield* nookData(id);

  const seq = yield* inNook(id, (folder) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      return yield* using(data, (ask) =>
        Effect.gen(function* () {
          const live = yield* refuseIfChanged();
          const ran = yield* migrationsOfData(ask);
          const migrations = migrationsIn(files);

          if (!startsWith(migrations, ran)) {
            return yield* new CantPublish({
              problems: ["The migrations no longer match its data. Check it again."],
            });
          }
          if (live !== undefined) {
            yield* keepCopy(ask, folder, live.seq);
          }
          const seq = yield* addVersion({ files, program, functions, page, summary, threadId });

          yield* migrateTo(ask, migrations, ran, seq);
          yield* makeLive(seq);

          return seq;
        }).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      );
    }),
  );
  yield* markChanged(id);

  return seq;
});

const Compared = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ table: Schema.String, now: Schema.Int, before: Schema.Int })),
);

const newestCopyOf = (folder: string, version: number) =>
  Effect.map(dataCopies(folder), (copies) => copies.find((copy) => copy.version === version));

export const dataBackThen = Effect.fn("nooks.dataBackThen")(function* (
  id: string,
  version: number,
) {
  const { using } = yield* NookProcesses;
  const copy = yield* newestCopyOf(yield* nookFolder(id), version);

  if (copy === undefined) {
    return Option.none();
  }
  const compared = yield* using(yield* nookData(id), (ask) =>
    ask({ type: "compare", earlier: copy.file }),
  );

  return Option.some({
    takenAt: copy.takenAt,
    tables: yield* Effect.orDie(Schema.decodeEffect(Compared)(compared)),
  });
});

export const goBackTo = Effect.fn("nooks.goBackTo")(function* (
  id: string,
  seq: number,
  { withData }: { readonly withData: boolean },
) {
  const { using } = yield* NookProcesses;

  yield* inNook(id, (folder) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      yield* using(yield* nookData(id), (ask) =>
        Effect.gen(function* () {
          const live = Option.getOrUndefined(yield* liveVersion());
          const wanted = Option.getOrUndefined(yield* versionWith(seq));

          if (live === undefined || wanted === undefined) {
            return yield* new CantGoBack({ why: "There's no such version." });
          }
          if (live.seq === seq) {
            return yield* new CantGoBack({ why: "It's already on that version." });
          }
          if (withData) {
            const copy = yield* newestCopyOf(folder, seq);

            if (copy === undefined) {
              return yield* new CantGoBack({ why: "Its data from then isn't kept anymore." });
            }
            yield* ask({ type: "copy", from: copy.file, to: waitingData(folder) });
            yield* keepCopy(ask, folder, live.seq);
            yield* makeLive(seq, { restoring: true });

            return yield* finishRestoring(folder);
          }
          const ran = yield* migrationsOfData(ask);
          const migrations = migrationsIn(wanted.files);

          if (!startsWith(migrations, ran) && !startsWith(ran, migrations)) {
            return yield* new CantGoBack({
              why: "That version only works with its own data. Go back with the data too.",
            });
          }
          if (migrations.length > ran.length) {
            yield* keepCopy(ask, folder, live.seq);
          }
          yield* migrateTo(ask, migrations, ran, seq);
          yield* makeLive(seq);
        }).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      );
    }),
  );
  yield* markChanged(id);
});
