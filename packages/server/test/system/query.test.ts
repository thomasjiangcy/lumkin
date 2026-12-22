import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer } from "effect";

import { Member } from "#member/member.ts";
import { Database } from "#database/database.ts";
import { run } from "./lumkin.ts";

it.live("answers a question about its database, and nothing it keeps secret", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    yield* Layer.build(
      Database.pipe(Layer.provide(Layer.succeed(Member, { id: "someone", folder: directory }))),
    );

    const ask = (sql: string) =>
      Effect.map(
        run(
          ["query"],
          {},
          JSON.stringify({
            file: `${directory}/lumkin.db`,
            sql,
            zone: "UTC",
            now: 0,
            within: 5000,
            calendar: [],
          }),
        ),
        ({ stdout }) => JSON.parse(stdout),
      );

    expect(yield* ask("select kind, now() from threads")).toEqual({
      ok: true,
      columns: ["kind", "now()"],
      rows: [["main", "1970-01-01 00:00:00"]],
      more: false,
    });
    expect(yield* ask("select * from secrets")).toMatchObject({ ok: false });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
