import { Effect } from "effect";

import { readSkill } from "#skills/skills.ts";
import type { Sections } from "#prompt/sections.ts";
import { instructionsIn } from "#thread/instructions.ts";
import type { Build } from "./builds.ts";

export const nookInstructions = Effect.fnUntraced(function* ({ designs }: Pick<Build, "designs">) {
  return [
    ...instructionsIn("nook", false),
    { name: "making-nooks", text: yield* readSkill("making-nooks") },
    ...(designs ? [{ name: "designing-nooks", text: yield* readSkill("designing-nooks") }] : []),
  ] satisfies Sections;
});
