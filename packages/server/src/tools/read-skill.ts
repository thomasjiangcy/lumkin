import { Effect, Schema } from "effect";

import { fileSkills, nookSkills, readSkill, type SkillName } from "#skills/skills.ts";
import { makeTool, text } from "./tool.ts";

const reading = <const Names extends ReadonlyArray<SkillName>>(names: Names, description: string) =>
  makeTool({
    name: "skill__read",
    description,
    parameters: Schema.Struct({ name: Schema.Literals(names) }),
    replay: "safe",
    readOnly: true,
    execution: "parallel",
    run: ({ name }) => Effect.map(readSkill(name), text),
  });

export const readNookSkill = reading(
  nookSkills,
  "Reads your instructions for a kind of work: making-nooks for tables, functions and the page, and designing-nooks for how a nook looks, reads and feels.",
);

export const readFileSkill = reading(
  fileSkills,
  "Reads your instructions for making or changing a kind of file: word-files (.docx), spreadsheets (.xlsx) or presentations (.pptx). Read the one that fits first, before you write any code for it. You don't need it only to read a file or work something out from it.",
);
