import { createHash, randomUUID } from "node:crypto";

import { Clock, Effect, Option, Schema } from "effect";
import { Tool as AiTool } from "effect/ai";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import type { RegisteredTool } from "#tools/registry.ts";
import { version } from "#version.ts";
import { toToolkit } from "./prompt.ts";
import { render, type Sections } from "#prompt/sections.ts";

export const ToolDescriptions = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    description: Schema.optionalKey(Schema.String),
    inputSchema: Schema.Json,
  }),
);

export const describeTools = (tools: ReadonlyArray<RegisteredTool>) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(ToolDescriptions))(
    JSON.stringify(
      Object.values(toToolkit(tools).tools).map((tool) => ({
        name: tool.name,
        description: AiTool.getDescription(tool),
        inputSchema: AiTool.getJsonSchema(tool),
      })),
    ),
  );

export const setupOf = Effect.fn("setups.of")(function* (made: {
  readonly instructions: Sections;
  readonly tools: ReadonlyArray<RegisteredTool>;
  readonly effort: string;
  readonly timeZone: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const setup = {
    version,
    instructions: render(made.instructions),
    tools: JSON.stringify(describeTools(made.tools)),
    effort: made.effort,
    time_zone: made.timeZone,
  };
  const hash = createHash("sha256").update(JSON.stringify(setup)).digest("hex");
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ id: Id }),
    execute: (wanted) => sql`select id from setups where hash = ${wanted}`,
  })(hash);
  const known = yield* find;

  if (Option.isSome(known)) {
    return known.value.id;
  }

  yield* sql`insert into setups ${sql.insert({
    id: randomUUID(),
    hash,
    ...setup,
    created_at: yield* Clock.currentTimeMillis,
  })} on conflict (hash) do nothing`;

  return yield* Effect.map(Effect.flatMap(find, Effect.fromOption), ({ id }) => id);
});
