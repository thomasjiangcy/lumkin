import { createHash } from "node:crypto";

import { Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import type { Sections } from "#prompt/sections.ts";
import { noteFrom, type Told } from "#prompt/told.ts";
import type { RegisteredTool } from "#tools/registry.ts";
import type { Claim } from "./claims.ts";
import { appendInTransaction, type Event } from "./events.ts";
import { toldSince } from "./prompt.ts";
import { describeTools, ToolDescriptions } from "./setups.ts";

const withoutWording = (schema: typeof Schema.Json.Type) =>
  JSON.stringify(schema, (key, value: unknown) =>
    key === "description" && typeof value === "string" ? undefined : value,
  );

const inputsOf = (tools: typeof ToolDescriptions.Type): Told["tools"] =>
  Object.fromEntries(
    tools.map(({ name, inputSchema }) => [
      name,
      createHash("sha256").update(withoutWording(inputSchema)).digest("base64url"),
    ]),
  );

const toolsBeforeEvents = Effect.fnUntraced(function* (events: ReadonlyArray<Event>) {
  if (events.some(({ type }) => type === "instructions")) {
    return undefined;
  }
  const setupId = events
    .flatMap((event) =>
      event.type === "model-responded" &&
      event.data.stopReason !== "error" &&
      event.data.stopReason !== "aborted"
        ? [event.data.setupId]
        : [],
    )
    .at(-1);

  if (setupId === undefined) {
    return undefined;
  }
  const sql = yield* SqlClient.SqlClient;
  const found = yield* SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ tools: Schema.fromJsonString(ToolDescriptions) }),
    execute: (id) => sql`select tools from setups where id = ${id}`,
  })(setupId);

  return Option.getOrUndefined(Option.map(found, ({ tools }) => inputsOf(tools)));
});

export const tell = Effect.fn("thread.tell")(function* (
  claim: Claim,
  events: ReadonlyArray<Event>,
  {
    sections,
    tools,
    timeZone,
  }: {
    readonly sections: Sections;
    readonly tools: ReadonlyArray<RegisteredTool>;
    readonly timeZone: string;
  },
) {
  const now: Told = { sections, tools: inputsOf(describeTools(tools)), timeZone };
  const add = (data: Told) => appendInTransaction(claim, { type: "instructions", data });
  const told = [...events];
  let before = toldSince(events).at(-1)?.data;

  if (before === undefined) {
    before = { ...now, tools: (yield* toolsBeforeEvents(events)) ?? now.tools };
    told.push(yield* add(before));
  }
  if (noteFrom(before, now) !== "" || before.timeZone !== timeZone) {
    told.push(yield* add(now));
  }

  return told;
});
