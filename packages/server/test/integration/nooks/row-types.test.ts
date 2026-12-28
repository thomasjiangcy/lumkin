import { DatabaseSync } from "node:sqlite";

import { expect, it } from "vitest";

import { columnsOf, readTables } from "#nooks/row-types.ts";

const schema = `
  create table items (
    id integer primary key, title text not null, note text, cost real not null, place_id integer
  ) strict;
  create table places (id integer primary key, name text not null) strict;
`;

const rows = `
  insert into places values (1, 'Shop');
  insert into items values (1, 'Milk', null, 2.5, 1), (2, 'Bread', 'Rye', 3, null);
`;

const cases: ReadonlyArray<readonly [sql: string, types: ReadonlyArray<string>]> = [
  ["select id, title, note from items", ["number", "string", "string | null"]],
  ['select "title" from "items"', ["string"]],
  [
    "select i.title, p.name from items i left join places p on p.id = i.place_id",
    ["string", "string | null"],
  ],
  ["select i.title, p.name from items i join places p on p.id = i.place_id", ["string", "string"]],
  [
    `select a.title, p.name, q.name as other from items a join places p on p.id = 1
     left join (select * from places) q on q.id = a.place_id`,
    ["string", "string | null", "string | null"],
  ],
  [
    `select i.title, m.cost, p.name from items i join (select 1 as one) o
     left join places p on p.id = i.place_id left join (select * from items) m on m.id = 9`,
    ["string | null", "number | null", "string | null"],
  ],
  [
    "select one.title, two.title as other from items one left join items two on two.id = one.id + 1",
    ["string | null", "string | null"],
  ],
  [
    "select i.title, p.name from places p right join items i on p.id = i.place_id",
    ["string | null", "string | null"],
  ],
  [
    "select i.title, p.name from places p full join items i on p.id = i.place_id",
    ["string | null", "string | null"],
  ],
  ["select title from items union select null", ["string | null"]],
  ["select title, count(*) as many from items where id > 9", ["string | null", "number"]],
  ["select title, count(*) as many from items group by title", ["string", "number"]],
  [
    "select sum(cost), max(title), min(cost) as least, max(place_id) from items where id > 9",
    ["number | null", "string | null", "number | null", "number | null"],
  ],
  ["select coalesce(sum(cost), 0) as spent from items", ["number"]],
  [
    "select ifnull(note, '') as note, coalesce(note, place_id) from items",
    ["string", "string | number | null"],
  ],
  [
    "select title || '!' as loud, cost * 2 as twice, cast(cost as integer), 3 as three from items",
    ["string | null", "number | null", "number | null", "number"],
  ],
  [
    `select title, (select name from places where id = 9) as place, case when id = 1 then 'a' end
     from items`,
    ["string", "string | null", "Value"],
  ],
  [
    "select * from (select (select name from places where id = 9) as place from items)",
    ["string | null"],
  ],
  [
    "with cheap as (select * from items where cost < 3) select title, note from cheap",
    ["string", "string | null"],
  ],
  [
    `with placed as (select i.id, p.name from items i left join places p on p.id = i.place_id)
     select places.id, placed.name from places join placed`,
    ["number | null", "string | null"],
  ],
  ["insert into places (name) values ('Home') returning id, name", ["number", "string"]],
];

const fits = (value: unknown, type: string) =>
  type
    .split(" | ")
    .some((each) =>
      each === "Value" ? true : each === "null" ? value === null : typeof value === each,
    );

it("types each column by what its rows can really hold", () => {
  for (const [sql, expected] of cases) {
    using database = new DatabaseSync(":memory:");
    database.exec(schema);
    const columns = columnsOf(database.prepare(sql), sql, readTables(database));
    database.exec(rows);

    expect(
      columns.map(({ type }) => type),
      sql,
    ).toEqual(expected);
    for (const row of database.prepare(sql).all()) {
      for (const { name, type } of columns) {
        expect(
          fits(row[name], type),
          `${sql}: ${name} is ${JSON.stringify(row[name])}, not ${type}`,
        ).toBe(true);
      }
    }
  }
});
