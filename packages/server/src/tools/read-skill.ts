import { Effect, Schema } from "effect";

import { readSkill as read, skills } from "#skills/skills.ts";
import { makeTool, text } from "./tool.ts";

export const readSkill = makeTool({
  name: "skill__read",
  description:
    "Reads your instructions for a kind of work: making-nooks for tables, functions and the page, and designing-nooks for how a nook looks, reads and feels.",
  parameters: Schema.Struct({ name: Schema.Literals(skills) }),
  replay: "safe",
  readOnly: true,
  execution: "parallel",
  run: ({ name }) => Effect.map(read(name), text),
});
