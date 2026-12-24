import { isDeepStrictEqual } from "node:util";

import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import type { Event } from "./events.ts";
import { inPrompt } from "./prompt.ts";

const Tools = Schema.Array(Schema.Struct({ name: Schema.String, inputSchema: Schema.Json }));

type Inputs = ReadonlyMap<string, unknown>;

const withoutWording = (schema: typeof Schema.Json.Type): unknown =>
  JSON.parse(
    JSON.stringify(schema, (key, value: unknown) =>
      key === "description" && typeof value === "string" ? undefined : value,
    ),
  );

const line = (label: string, names: ReadonlyArray<string>) =>
  names.length === 0 ? [] : [`${label}: ${names.join(", ")}`];

const noteOn = (before: Inputs, after: Inputs) => {
  const lines = [
    ...line(
      "No longer available",
      [...before.keys()].filter((name) => !after.has(name)),
    ),
    ...line(
      "New",
      [...after.keys()].filter((name) => !before.has(name)),
    ),
    ...line(
      "Inputs changed",
      [...after.keys()].filter(
        (name) => before.has(name) && !isDeepStrictEqual(before.get(name), after.get(name)),
      ),
    ),
  ];

  return lines.length === 0
    ? undefined
    : `Your tools have changed since your last reply.\n<tools-changed>\n${lines.join("\n")}\n</tools-changed>`;
};

const inputsOf = Effect.fnUntraced(function* (setupIds: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* SqlSchema.findAll({
    Request: Schema.Array(Id),
    Result: Schema.Struct({ id: Id, tools: Schema.fromJsonString(Tools) }),
    execute: (ids) => sql`select id, tools from setups where ${sql.in("id", ids)}`,
  })(setupIds);

  return new Map<string, Inputs>(
    rows.map(({ id, tools }) => [
      id,
      new Map(tools.map(({ name, inputSchema }) => [name, withoutWording(inputSchema)])),
    ]),
  );
});

export const toolsChanged = Effect.fn("thread.toolsChanged")(function* (
  events: ReadonlyArray<Event>,
  setupId: string,
) {
  const made = inPrompt(events).kept.flatMap((event) =>
    event.type === "model-responded" &&
    event.data.setupId !== undefined &&
    event.data.stopReason !== "error" &&
    event.data.stopReason !== "aborted"
      ? [{ eventId: event.id, setupId: event.data.setupId }]
      : [],
  );
  const setupIds = new Set([...made.map((reply) => reply.setupId), setupId]);
  const before = new Map<string, string>();

  if (made.length === 0 || setupIds.size === 1) {
    return { before, now: undefined };
  }

  const inputs = yield* inputsOf([...setupIds]);
  const between = (from: string | undefined, to: string) => {
    const earlier = from === undefined || from === to ? undefined : inputs.get(from);
    const later = inputs.get(to);

    return earlier === undefined || later === undefined ? undefined : noteOn(earlier, later);
  };

  for (const [index, reply] of made.entries()) {
    const note = between(made[index - 1]?.setupId, reply.setupId);

    if (note !== undefined) {
      before.set(reply.eventId, note);
    }
  }

  return { before, now: between(made.at(-1)?.setupId, setupId) };
});
