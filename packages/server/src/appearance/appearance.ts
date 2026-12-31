import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import type { Appearance } from "@lumkin/api/appearance.ts";
import type { Sections } from "#prompt/sections.ts";
import { Updates } from "#updates.ts";
import { coloursFrom } from "./colours.ts";

const kind = "everyday";

const Chosen = Schema.Struct({
  name: Schema.NullOr(Schema.String),
  colour: Schema.NullOr(Schema.String),
});

export type Chosen = typeof Chosen.Type;

const nothing: Chosen = { name: null, colour: null };

export const readChosen = Effect.fn("appearance.chosen")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Chosen,
    execute: (kind) => sql`select name, colour from appearances where kind = ${kind}`,
  })(kind);

  return Option.getOrElse(found, () => nothing);
});

export const readAppearance = Effect.fn("appearance.read")(function* () {
  const { name, colour } = yield* readChosen();

  return {
    name,
    colours: colour === null ? null : coloursFrom(colour),
  } satisfies Appearance;
});

export const updateAppearance = Effect.fn("appearance.update")(function* (change: Partial<Chosen>) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  const changed = yield* sql.withTransaction(
    Effect.gen(function* () {
      const before = yield* readChosen();
      const after = { ...before, ...change };

      yield* sql`
        insert into appearances ${sql.insert({ kind, ...after, changed_at: now })}
        on conflict (kind) do update
        set name = excluded.name, colour = excluded.colour, changed_at = excluded.changed_at
      `;
      return { before, after };
    }),
  );
  yield* Effect.flatMap(Updates, ({ send }) => send({ type: "appearance-changed" }));

  return changed;
});

export const appearanceSection = Effect.map(readChosen(), ({ name, colour }): Sections => {
  const facts = [
    ...(name === null ? [] : [`The owner named you ${name}, so that's your name with them.`]),
    ...(colour === null ? [] : [`They see you as a small flame, and made it ${colour}.`]),
  ];

  return facts.length === 0 ? [] : [{ name: "Your name and look", text: facts.join(" ") }];
});
