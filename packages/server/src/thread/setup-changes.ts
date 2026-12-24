import { isDeepStrictEqual } from "node:util";

import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import type { Event } from "./events.ts";
import { inPrompt, type SetupNotes } from "./prompt.ts";
import { changes, Section, type Sections } from "#prompt/sections.ts";

const Tools = Schema.Array(Schema.Struct({ name: Schema.String, inputSchema: Schema.Json }));

type Inputs = ReadonlyMap<string, unknown>;
type Setup = {
  readonly instructions: string;
  readonly sections: Sections | null;
  readonly inputs: Inputs;
};

export type Told = { readonly instructions: string; readonly notes: SetupNotes };

const withoutWording = (schema: typeof Schema.Json.Type): unknown =>
  JSON.parse(
    JSON.stringify(schema, (key, value: unknown) =>
      key === "description" && typeof value === "string" ? undefined : value,
    ),
  );

const line = (label: string, names: ReadonlyArray<string>) =>
  names.length === 0 ? [] : [`${label}: ${names.join(", ")}`];

const toolsNote = (before: Inputs, after: Inputs) => {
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

const instructionsNote = (before: Setup, after: Setup) => {
  if (before.instructions === after.instructions) {
    return undefined;
  }
  const said =
    before.sections === null || after.sections === null
      ? `Everything in them now:\n\n${after.instructions}`
      : changes(before.sections, after.sections);

  return said === ""
    ? undefined
    : `Your instructions have changed since your last reply.\n<instructions-changed>\n${said}\n</instructions-changed>`;
};

const readSetups = Effect.fnUntraced(function* (setupIds: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* SqlSchema.findAll({
    Request: Schema.Array(Id),
    Result: Schema.Struct({
      id: Id,
      instructions: Schema.String,
      sections: Schema.NullOr(Schema.fromJsonString(Schema.Array(Section))),
      tools: Schema.fromJsonString(Tools),
    }),
    execute: (ids) => sql`
      select id, instructions, sections, tools from setups where ${sql.in("id", ids)}
    `,
  })(setupIds);

  return new Map<string, Setup>(
    rows.map(({ id, instructions, sections, tools }) => [
      id,
      {
        instructions,
        sections,
        inputs: new Map(tools.map(({ name, inputSchema }) => [name, withoutWording(inputSchema)])),
      },
    ]),
  );
});

export const setupChanges = Effect.fn("thread.setupChanges")(function* (
  events: ReadonlyArray<Event>,
  setupId: string,
) {
  const made = inPrompt(events).kept.flatMap((event) =>
    event.type === "model-responded" &&
    event.data.setupId !== undefined &&
    event.data.stopReason !== "error" &&
    event.data.stopReason !== "aborted"
      ? [{ eventId: event.id, seq: event.seq, setupId: event.data.setupId }]
      : [],
  );
  const compacted = events.findLast((event) => event.type === "compacted");
  const startsAt = compacted?.seq ?? 0;
  const startsWith =
    compacted?.data.setupId ?? made.find(({ seq }) => seq > startsAt)?.setupId ?? setupId;
  const setups = yield* readSetups([
    ...new Set([...made.map((reply) => reply.setupId), startsWith, setupId]),
  ]);

  const noteFrom = (
    tools: string | undefined,
    instructions: string | undefined,
    to: string,
  ): string | undefined => {
    const after = setups.get(to);
    const toolsBefore = setups.get(tools ?? to);
    const instructionsBefore = setups.get(instructions ?? to);

    if (after === undefined) {
      return undefined;
    }
    const notes = [
      toolsBefore === undefined ? undefined : toolsNote(toolsBefore.inputs, after.inputs),
      instructionsBefore === undefined ? undefined : instructionsNote(instructionsBefore, after),
    ].filter((note) => note !== undefined);

    return notes.length === 0 ? undefined : notes.join("\n\n");
  };

  const before = new Map<string, string>();
  let last: string | undefined;
  let told = startsWith;

  for (const { eventId, seq, setupId } of made) {
    const isLater = seq > startsAt;
    const note = noteFrom(last, isLater ? told : undefined, setupId);

    if (note !== undefined) {
      before.set(eventId, note);
    }
    last = setupId;
    told = isLater ? setupId : told;
  }

  const { instructions } = yield* Effect.fromNullishOr(setups.get(startsWith));

  return {
    instructions,
    notes: { before, now: noteFrom(last, told, setupId) },
  } satisfies Told;
});
