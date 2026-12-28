import { readFile } from "node:fs/promises";
import { join } from "node:path";
import * as sea from "node:sea";

import { Effect } from "effect";

export const skills = ["making-nooks", "designing-nooks"] as const;

export type SkillName = (typeof skills)[number];

const opening = /^---\n[\s\S]*?\n---\n+/;

export const readSkill = (name: SkillName) =>
  Effect.promise(async () => {
    const text = sea.isSea()
      ? sea.getAsset(`skills/${name}/SKILL.md`, "utf8")
      : await readFile(join(import.meta.dirname, name, "SKILL.md"), "utf8");

    return text.replace(opening, "");
  });
