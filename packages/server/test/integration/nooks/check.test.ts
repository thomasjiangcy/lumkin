import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer } from "effect";

import { checkNook, type Files, type SampleCall } from "#nooks/check.ts";
import { migrate, migrationsIn } from "#nooks/migrating.ts";
import { NookProcesses } from "#nooks/processes.ts";
import { offer, things } from "./sample-nook.ts";

const Checking = NookProcesses.layer.pipe(Layer.provideMerge(NodeFileSystem.layer));

const checked = Effect.fnUntraced(function* (
  files: Files,
  {
    calls = [],
    published,
    data = "",
  }: { calls?: ReadonlyArray<SampleCall>; published?: Files; data?: string } = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();

  const from = join(folder, "data.db");

  if (published !== undefined) {
    migrate(from, migrationsIn(published));
    using database = new DatabaseSync(from);
    database.exec(data);
  }

  return yield* checkNook({
    files,
    offer,
    data: { from, to: join(folder, "check.db") },
    calls,
    caller: { id: "ana", name: "Ana", through: "lumkin" },
    today: "2026-12-28",
  });
});

const typed = `type Id = { readonly id: number };
const byId = "select id, title, note from items where id = ?" as const;
const first = <A,>(all: readonly A[]): A | null => all[0] ?? null;
`;

const planted: ReadonlyArray<
  readonly [mistake: string, file: string, from: string, to: string, said: RegExp]
> = [
  ["a misspelt function", "page.tsx", 'useQuery("items"', 'useQuery("itmes"', /"itmes"/],
  ["a misspelt input", "page.tsx", "{ title: values.title", "{ titel: values.title", /titel/],
  ["a field the query lacks", "page.tsx", "title={item.title}", "title={item.name}", /'name'/],
  ["data used before it's there", "page.tsx", "  if (!items) return null;\n", "", /undefined/],
  [
    "a column renamed in the SQL",
    "functions.ts",
    "select id, title, note, added_on",
    "select id, title as name, note, added_on",
    /page\.tsx.*'title'/,
  ],
  [
    "an empty value shown as text",
    "page.tsx",
    'item.note ?? "No note"',
    "item.note.toUpperCase()",
    /null/,
  ],
  [
    "too many values",
    "functions.ts",
    "values (?, ?)",
    "values (?, ?, ?)",
    /3 values for 2 columns/,
  ],
  [
    "a value left out",
    "functions.ts",
    "done ? 1 : 0, id).changes",
    "id).changes",
    /Expected 3 arguments/,
  ],
  ["a misspelt table", "functions.ts", '"update items', '"update item', /no such table: item/],
  [
    "SQL put together",
    "functions.ts",
    '"update items set done = ? where id = ?"',
    "`update items set done = ? where id = ${id}`",
    /one plain string/,
  ],
  [
    "SQL joined with +",
    "functions.ts",
    '"update items set done = ? where id = ?"',
    '"update items set done = ? where id = " + id',
    /one plain string/,
  ],
  ["a table that isn't strict", "migrations/0001.sql", ") strict", ")", /isn't strict/],
  ["a tag left open", "page.tsx", "</Form>", "", /page\.tsx: .*closing tag.*Form/],
  ["a list without keys", "page.tsx", "<Row key={item.id}", "<Row", /key/],
  [
    "a hook in a condition",
    "page.tsx",
    "const [adding",
    "if (items) useState(1);\n  const [adding",
    /rules-of-hooks/,
  ],
  [
    "a label without its field",
    "page.tsx",
    '<Field label="Name" name="title">',
    '<label>Name</label><Field label="Name" name="title">',
    /label/,
  ],
  [
    "a colour of its own",
    "page.css",
    "/* Nothing of its own */",
    ".x { color: #bbbbbb; }",
    /#bbbbbb/,
  ],
  [
    "the clock instead of today",
    "functions.ts",
    "title, today)",
    "title, Intl.DateTimeFormat().format())",
    /Intl/,
  ],
  ["a colour that wasn't offered", "look.json", "#2f6b4f", "#a43b2a", /leaf green/],
  ["typefaces that weren't offered", "look.json", '"clean"', '"heritage"', /clean or bold/],
  [
    "a font of its own",
    "page.css",
    "/* Nothing of its own */",
    ".x { font-family: Papyrus; }",
    /font by name/,
  ],
  ["emoji", "page.tsx", "No note", "No note 🎉", /emoji/],
  ["a misspelt icon", "page.tsx", 'name="plus"', 'name="pluss"', /pluss/],
  [
    "the network",
    "page.tsx",
    "const [adding",
    'void fetch("https://example.com");\n  const [adding',
    /doesn't work in a nook/,
  ],
  [
    "any",
    "page.tsx",
    'useQuery, useRoute } from "nook";',
    'useQuery, useRoute } from "nook";\nexport const odd: any = 1;',
    /any/,
  ],
  [
    "raw HTML",
    "page.tsx",
    "<h1>{item.title}</h1>",
    "<h1 dangerouslySetInnerHTML={{ __html: item.title }} />",
    /danger/i,
  ],
  [
    "code that doesn't read",
    "functions.ts",
    "export const item =",
    "export const = ",
    /functions\.ts: .*near/,
  ],
  [
    "a comment that switches checks off",
    "page.tsx",
    "function List",
    "/* oxlint-disable */ // @ts-nocheck\nfunction List",
    /switch checks off/,
  ],
  [
    "a comment that reads another file",
    "functions.ts",
    "export const items =",
    '/// <reference path="/etc/hosts" />\nexport const items =',
    /change how the file is read/,
  ],
  [
    "an import from outside",
    "page.tsx",
    'import { useState } from "preact/hooks";',
    'import { useState } from "preact/hooks";\nimport found from "/etc/hosts";',
    /Only nook, preact, preact\/hooks can be imported/,
  ],
  [
    "a type from outside",
    "functions.ts",
    "export const items =",
    'export type Odd = import("/etc/hosts").Odd;\nexport const items =',
    /can't import anything/,
  ],
  [
    "functions imported by the page",
    "page.tsx",
    'import { useState } from "preact/hooks";',
    'import { useState } from "preact/hooks";\nimport { items } from "./functions";',
    /can be imported/,
  ],
  [
    "no page to show",
    "page.tsx",
    "export default function App",
    "export function App",
    /export its page/,
  ],
  [
    "two statements in one string",
    "functions.ts",
    '"update items set done = ? where id = ?"',
    '"update items set done = ? where id = ?; delete from items"',
    /one statement at a time/,
  ],
  [
    "a query that writes",
    "functions.ts",
    '"select id, title, note from items where id = ?"',
    '"delete from items where id = ? returning id, title, note"',
    /a query can only read/,
  ],
  [
    "two columns with one name",
    "functions.ts",
    "select id, title, note from",
    "select id, title, note, title from",
    /two columns are called title/,
  ],
  ["a blob", "migrations/0001.sql", "note text,", "note text, photo blob,", /photo is a blob/],
  [
    "a colour by name",
    "page.css",
    "/* Nothing of its own */",
    ".x { color: white; }",
    /uses white/,
  ],
  [
    "two statements at once",
    "migrations/0001.sql",
    ") strict;",
    ") strict; pragma user_version = 9;",
    /only add/,
  ],
];

it.live("takes the nook's own typefaces by name", () =>
  Effect.gen(function* () {
    const { problems } = yield* checked({
      ...things,
      "page.css": ".x { font-family: var(--display); }\n.y { font-family:var(--sans) }\n",
    });

    expect(problems).toEqual([]);
  }).pipe(Effect.provide(Checking)),
);

it.live("takes a nook that's right", () =>
  Effect.gen(function* () {
    const { problems, built, results } = yield* checked(things, {
      calls: [
        { name: "addItem", input: { title: "Milk" } },
        { name: "items", input: { done: false } },
        { name: "item", input: { id: 1 } },
        { name: "setDone", input: { id: 9, done: true } },
        { name: "gone", input: {} },
      ],
    });

    expect(problems).toEqual([]);
    expect(built?.functions.map(({ name, kind }) => `${kind} ${name}`)).toEqual([
      "query items",
      "query item",
      "mutation addItem",
      "mutation setDone",
    ]);
    expect(built?.page).toContain('require("nook")');
    expect(results).toMatchObject([
      { returned: { changes: 1, lastId: 1 } },
      { returned: [{ id: 1, title: "Milk", note: null, added_on: "2026-12-28" }] },
      { returned: { id: 1, title: "Milk", note: null } },
      { failed: "That item is gone" },
      { failed: "There's no function called gone." },
    ]);
  }).pipe(Effect.provide(Checking)),
);

it.live("reads SQL in code that uses types", () =>
  Effect.gen(function* () {
    const written = (things["functions.ts"] ?? "").replace(
      `({ id }, { db }) => db.all("select id, title, note from items where id = ?", id)[0] ?? null`,
      "({ id }: Id, { db }) => first(db.all(byId, id satisfies number))",
    );
    const { problems } = yield* checked({ ...things, "functions.ts": `${typed}${written}` });

    expect(written).toContain("first(db.all(");
    expect(problems).toEqual([]);
  }).pipe(Effect.provide(Checking)),
);

it.live("takes words that only look like mistakes", () =>
  Effect.gen(function* () {
    const { problems } = yield* checked({
      ...things,
      "functions.ts": (things["functions.ts"] ?? "")
        .replace("Ticks one off, or puts it back", "Update an item to be done")
        .replace("One item", "Select one item from the list")
        .replace("That item is gone", "Delete it from the list instead")
        .replace('"select id, title, note from', '"-- One item\\nselect id, title, note from'),
      "page.css": `/* was #fff */
#add { color: var(--accent); }
a:hover #fab { white-space: nowrap; background: url(#fade); }
`,
    });

    expect(problems).toEqual([]);
  }).pipe(Effect.provide(Checking)),
);

it.live("finds every planted mistake, each for its own reason", () =>
  Effect.gen(function* () {
    const missed = yield* Effect.forEach(
      planted,
      Effect.fnUntraced(function* ([mistake, file, from, to, said]) {
        const text = things[file] ?? "";
        expect(text, mistake).toContain(from);

        const { problems } = yield* checked({ ...things, [file]: text.replace(from, () => to) });

        return said.test(problems.join("\n"))
          ? []
          : [`${mistake}: ${problems.join(" | ").slice(0, 300) || "nothing found"}`];
      }),
      { concurrency: 4 },
    );

    expect(missed.flat()).toEqual([]);
  }).pipe(Effect.provide(Checking)),
);

it.live("keeps published migrations as they were, and in order", () =>
  Effect.gen(function* () {
    const { "migrations/0001.sql": first = "", ...rest } = things;
    const problemsWith = (migrations: Files, published: Files = {}) =>
      Effect.map(checked({ ...rest, ...migrations }, { published }), ({ problems }) => problems);

    expect(yield* problemsWith({})).toEqual(["migrations/0001.sql is missing."]);
    expect(yield* problemsWith({ "migrations/0002.sql": first })).toEqual([
      "migrations/0002.sql should be 0001.sql, as they're numbered in order.",
    ]);
    expect(yield* problemsWith({ "migrations/0001.sql": `${first}-- changed` }, things)).toEqual([
      `migrations/0001.sql already ran on its data, so it can't change. Put it back as it was and add a new file. It was:\n${first}`,
    ]);
    expect(
      yield* problemsWith(
        { "migrations/0001.sql": first },
        { ...things, "migrations/0002.sql": "alter table items add column place text;" },
      ),
    ).toEqual([]);
    expect(yield* problemsWith({ "migrations/first.sql": first })).toEqual([
      "migrations/first.sql should be named like migrations/0001.sql.",
      "migrations/0001.sql is missing.",
    ]);
    expect(yield* problemsWith({ "migrations/0001.sql": first, "parts.tsx": "" })).toEqual([
      "parts.tsx isn't part of a nook. Delete it, or put what it does in page.tsx.",
    ]);
  }).pipe(Effect.provide(Checking)),
);

it.live("only lets migrations add", () =>
  Effect.gen(function* () {
    const withSecond = (sql: string) =>
      Effect.map(
        checked(
          { ...things, "migrations/0002.sql": sql },
          {
            published: things,
            data: `insert into items (title, note, added_on)
                values ('Milk', 'Oat', ''), ('Bread', null, '');`,
          },
        ),
        ({ problems }) => problems.join("\n"),
      );

    const refused = [
      "drop table items;",
      "delete from items;",
      "alter table items drop column note;",
      "alter table items rename to things;",
      "alter table items rename column note to remark;",
      "create trigger t after insert on items begin select 1; end;",
      "attach database '/tmp/other.db' as other;",
      "commit;",
      "insert into lumkin_migrations (name, sql) values ('0009.sql', '');",
      "alter table lumkin_migrations add column x text;",
      "insert into items (title, added_on) select load_extension('x'), '';",
      "create unique index one_each on items (title);",
      "update items set note = 'x';",
      "update items set title = null;",
      "update or replace items set id = 1;",
      "replace into items (id, title, added_on) values (1, 'x', '');",
      "insert into items (id, title, added_on) values (1, 'x', '') on conflict do update set title = 'x';",
      'drop trigger "keep rows 0"; delete from items;',
      "pragma recursive_triggers = off;",
    ];
    const taken = [
      "alter table items add column place text;",
      "create table places (id integer primary key, name text not null unique) strict;",
      "create index items_by_day on items (added_on);",
      "update items set note = '' where note is null;",
      "alter table items add column place text; update items set place = 'x';",
      "insert into items (title, added_on) values ('x', '');",
    ];
    const problems = yield* Effect.forEach([...refused, ...taken], withSecond, { concurrency: 4 });

    expect(
      refused.filter((_, index) => problems[index]?.startsWith("migrations/0002.sql: ") !== true),
    ).toEqual([]);
    expect(problems.slice(refused.length)).toEqual(taken.map(() => ""));
  }).pipe(Effect.provide(Checking)),
);
