import { join } from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer } from "effect";

import { checkNook } from "#nooks/check.ts";
import { composePage } from "#nooks/compose.ts";
import { pairings } from "#nooks/typefaces.ts";
import { NookProcesses } from "#nooks/processes.ts";
import { readSkill } from "#skills/skills.ts";

const example = (skill: string, language: string) => {
  const [, code] = new RegExp(`^\`\`\`${language}\\n([\\s\\S]*?)^\`\`\``, "m").exec(skill) ?? [];

  return code ?? expect.fail(`There's no ${language} example.`);
};

const rest = `
function Finished() {
  const items = useQuery("items", { done: true });
  return <ul class="rows">{items?.map((item) => <Row key={item.id} title={item.title} />)}</ul>;
}

function Item({ id }: { id: number }) {
  return (
    <main>
      <h1>{id}</h1>
      <button type="button" onClick={() => showUndo("Removed", () => call("addItem", { title: "" }))}>Remove</button>
    </main>
  );
}
`;

it.live("teaches with examples that pass its own checks", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectoryScoped();
    const making = yield* readSkill("making-nooks");
    const designing = yield* readSkill("designing-nooks");
    const { problems, built } = yield* checkNook({
      files: {
        "functions.ts": example(making, "ts"),
        "migrations/0001.sql": `create table items (
          id integer primary key, title text not null, added_on text not null, done integer not null default 0
        ) strict;`,
        "page.tsx": example(making, "tsx") + rest,
        "page.css": "",
        "look.json": example(designing, "json"),
        "notes.md": example(making, "md"),
      },
      data: { from: join(folder, "data.db"), to: join(folder, "trying.db") },
      caller: { id: "ana", name: "Ana", through: "lumkin" },
      today: "2026-12-28",
    });

    expect(problems).toEqual([]);
    expect(making + designing).not.toMatch(/^name: /m);

    const page = yield* composePage({
      name: "Things",
      page: built?.page ?? "",
      css: "",
      look: built?.look ?? expect.fail("It has no look."),
      language: "en",
    });
    const variables = designing.match(/(?<![\w-])--[a-z][\w-]*/g) ?? [];
    const classes = [...designing.matchAll(/(?<=[ (])\.([a-z][a-z-]+)/g)].map(([, name]) => name);

    expect(variables.length).toBeGreaterThan(15);
    expect(classes.length).toBeGreaterThan(10);
    expect(variables.filter((name) => !page.includes(`${name}:`))).toEqual([]);
    expect(classes.filter((name) => !page.includes(`.${name}`))).toEqual([]);
    for (const type of Object.keys(pairings)) {
      expect(designing).toContain(type);
    }
  }).pipe(
    Effect.scoped,
    Effect.provide(NookProcesses.layer.pipe(Layer.provideMerge(NodeFileSystem.layer))),
  ),
);
