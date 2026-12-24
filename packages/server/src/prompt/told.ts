import { Schema } from "effect";

import { changes, Section } from "./sections.ts";

export const Told = Schema.Struct({
  sections: Schema.Array(Section),
  tools: Schema.Record(Schema.String, Schema.String),
});
export type Told = typeof Told.Type;

const line = (label: string, names: ReadonlyArray<string>) =>
  names.length === 0 ? [] : [`${label}: ${names.join(", ")}`];

const toolsNote = (before: Told["tools"], now: Told["tools"]) => {
  const had = new Map(Object.entries(before));
  const has = new Map(Object.entries(now));
  const names = [...has.keys()];
  const lines = [
    ...line(
      "No longer available",
      [...had.keys()].filter((name) => !has.has(name)),
    ),
    ...line(
      "New",
      names.filter((name) => !had.has(name)),
    ),
    ...line(
      "Inputs changed",
      names.filter((name) => had.has(name) && had.get(name) !== has.get(name)),
    ),
  ];

  return lines.length === 0
    ? []
    : [
        `Your tools have changed since your last reply.\n<tools-changed>\n${lines.join("\n")}\n</tools-changed>`,
      ];
};

const sectionsNote = (before: Told["sections"], now: Told["sections"]) => {
  const changed = changes(before, now);

  return changed === ""
    ? []
    : [
        `Your instructions have changed since your last reply.\n<instructions-changed>\n${changed}\n</instructions-changed>`,
      ];
};

export const noteFrom = (before: Told, now: Told) => {
  const notes = [
    ...toolsNote(before.tools, now.tools),
    ...sectionsNote(before.sections, now.sections),
  ];

  return notes.length === 0 ? undefined : notes.join("\n\n");
};
