import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { type Appearance, Worn } from "@lumkin/api/appearance.ts";
import type { Sections } from "#prompt/sections.ts";
import { Updates } from "#updates.ts";
import { coloursFrom } from "./colours.ts";
import { Drawing } from "./drawing.ts";

const kind = "everyday";

const Chosen = Schema.Struct({
  name: Schema.NullOr(Schema.String),
  colour: Schema.NullOr(Schema.String),
  wearing: Schema.fromJsonString(Schema.Array(Schema.Int)),
  worn: Schema.NullOr(Schema.fromJsonString(Worn)),
});

export type Chosen = typeof Chosen.Type;

const Kept = Schema.Struct({ seq: Schema.Int, ...Drawing.fields });

export type Kept = typeof Kept.Type;

const nothing: Chosen = { name: null, colour: null, wearing: [], worn: null };
const encode = Schema.encodeSync(Chosen);

export const readChosen = Effect.fn("appearance.chosen")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Chosen,
    execute: (kind) =>
      sql`select name, colour, wearing, worn from appearances where kind = ${kind}`,
  })(kind);

  return Option.getOrElse(found, () => nothing);
});

export const readDrawings = Effect.fn("appearance.drawings")(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Kept,
    execute: () => sql`select seq, name, place, svg from drawings order by seq`,
  })();
});

const keep = Effect.fnUntraced(function* ({ name, place, svg }: Drawing, now: number) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ readonly seq: number }>`
    insert into drawings ${sql.insert({ name, place, svg, created_at: now })}
    on conflict (place, svg) do update set name = excluded.name
    returning seq
  `;

  return row!.seq;
});

export const readAppearance = Effect.fn("appearance.read")(function* () {
  const { name, colour, worn } = yield* readChosen();

  return {
    name,
    colours: colour === null ? null : coloursFrom(colour),
    worn,
  } satisfies Appearance;
});

export const updateAppearance = Effect.fn("appearance.update")(function* (
  change: Partial<Chosen>,
  drawings: ReadonlyArray<Drawing> = [],
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  const changed = yield* sql.withTransaction(
    Effect.gen(function* () {
      const before = yield* readChosen();
      const added = yield* Effect.forEach(drawings, (drawing) => keep(drawing, now));
      const wearing = [...new Set([...(change.wearing ?? before.wearing), ...added])];
      const after = { ...before, ...change, wearing };

      yield* sql`
        insert into appearances ${sql.insert({ kind, ...encode(after), changed_at: now })}
        on conflict (kind) do update
        set name = excluded.name, colour = excluded.colour, wearing = excluded.wearing,
          worn = excluded.worn, changed_at = excluded.changed_at
      `;
      return { before, after };
    }),
  );
  yield* Effect.flatMap(Updates, ({ send }) => send({ type: "appearance-changed" }));

  return changed;
});

export const listed = (wearing: ReadonlyArray<number>, drawings: ReadonlyArray<Kept>) =>
  wearing
    .flatMap((seq) => drawings.filter((drawing) => drawing.seq === seq))
    .map(({ seq, name }) => `${name} (${seq})`)
    .join(", ");

export const appearanceSection = Effect.gen(function* () {
  const { name, colour, wearing } = yield* readChosen();
  const facts = [
    ...(name === null ? [] : [`The owner named you ${name}, so that's your name with them.`]),
    ...(colour === null ? [] : [`They see you as a small flame, and made it ${colour}.`]),
    ...(wearing.length === 0
      ? []
      : [`You're wearing something you drew: ${listed(wearing, yield* readDrawings())}.`]),
  ];

  return (
    facts.length === 0 ? [] : [{ name: "Your name and look", text: facts.join(" ") }]
  ) satisfies Sections;
});
