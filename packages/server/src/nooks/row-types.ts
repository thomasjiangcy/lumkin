import type { DatabaseSync } from "node:sqlite";

export type Tables = {
  readonly filled: ReadonlySet<string>;
  readonly named: ReadonlyMap<string, string>;
};

export type Column = { readonly name: string; readonly type: string };

const jsTypes: Readonly<Record<string, string>> = {
  INTEGER: "number",
  INT: "number",
  REAL: "number",
  TEXT: "string",
};

export const readTables = (database: DatabaseSync): Tables => {
  const columns = database
    .prepare(
      `select t.name as "table", c.name as "column", upper(c.type) as type,
         c."notnull" = 1 or c.pk > 0 as filled
       from pragma_table_list t, pragma_table_info(t.name) c
       where t.schema = 'main' and t.type = 'table' and t.name not like 'sqlite~_%' escape '~'`,
    )
    .all()
    .map(({ table, column, type, filled }) => ({
      table: String(table),
      column: String(column),
      type: jsTypes[String(type)] ?? "Value",
      filled: filled === 1,
    }));
  const byName = Map.groupBy(columns, ({ column }) => column.toLowerCase());

  return {
    filled: new Set(
      columns.flatMap(({ table, column, filled }) => (filled ? [`${table}.${column}`] : [])),
    ),
    named: new Map(
      [...byName].map(([name, same]) => {
        const types = new Set(same.map(({ type }) => type));

        return [name, types.size === 1 ? (same[0]?.type ?? "Value") : "Value"];
      }),
    ),
  };
};

const comments = /--[^\n]*|\/\*[\s\S]*?\*\//;
const quoted = /'(?:[^']|'')*'|"(?:[^"]|"")*"/;
const notCode = new RegExp(`${quoted.source}|${comments.source}`, "g");

export const withoutQuoted = (sql: string) =>
  sql.replaceAll(notCode, (found) => (/^['"]/.test(found) ? "''" : " "));

const withoutNamesQuoted = (sql: string) => withoutQuoted(sql.replaceAll(/"(\w+)"/g, "$1"));

const outermost = (sql: string): string => {
  const flatter = sql.replaceAll(/\([^()]*\)/g, " ~ ");

  return flatter === sql ? sql : outermost(flatter);
};

const inBrackets = (sql: string) => {
  const found: Array<string> = [];
  let depth = 0;
  let start = 0;

  for (const [index, letter] of Array.from(sql).entries()) {
    depth += letter === "(" ? 1 : letter === ")" ? -1 : 0;
    if (depth === 0 && letter === ",") {
      found.push(sql.slice(start, index).trim());
      start = index + 1;
    }
  }

  return [...found, sql.slice(start).trim()];
};

const selected = (sql: string) => {
  const list = /^\s*select\s+(?:distinct\s+)?/i.exec(sql);

  if (list === null) {
    return [];
  }
  let depth = 0;
  for (let index = list[0].length; index < sql.length; index++) {
    depth += sql[index] === "(" ? 1 : sql[index] === ")" ? -1 : 0;
    if (depth === 0 && /^\sfrom\s/i.test(sql.slice(index, index + 6))) {
      return inBrackets(sql.slice(list[0].length, index));
    }
  }

  return inBrackets(sql.slice(list[0].length));
};

const numbers = /^(?:sum|avg|abs|round|length|julianday|unixepoch|sign)\s*\(/i;
const alwaysNumbers = /^(?:count|total|row_number|rank|dense_rank|changes)\s*\(/i;
const texts =
  /^(?:group_concat|string_agg|strftime|date|time|datetime|substr|substring|lower|upper|trim|ltrim|rtrim|replace|printf|format)\s*\(/i;
const castTo = /^cast\s*\([\s\S]*\bas\s+(\w+)\s*\)/i;
const orElse = /^(?:coalesce|ifnull)\s*\(([\s\S]*)\)$/i;

const smallestOrLargest = /^(?:min|max)\s*\(([\s\S]*)\)$/i;
const columnName = /^(?:\w+\.)?([a-z_]\w*)$/i;

const typeOfExpression = (written: string, named: ReadonlyMap<string, string>): string => {
  const expression = written.replace(/\s+as\s+\w+$/i, "").trim();
  const flat = outermost(expression);

  if (/^-?\d+(?:\.\d+)?$/.test(expression)) {
    return "number";
  }
  if (expression === "''") {
    return "string";
  }
  if (flat.includes("->")) {
    return "Value";
  }
  if (flat.includes("||")) {
    return "string | null";
  }
  if (/^case\b/i.test(flat)) {
    return "Value";
  }
  if (/[-+*/%]/.test(flat)) {
    return "number | null";
  }
  const [, castType = ""] = castTo.exec(expression) ?? [];

  if (castType !== "") {
    return `${jsTypes[castType.toUpperCase()] ?? "Value"} | null`;
  }
  const [, column] = columnName.exec(expression) ?? [];

  if (column !== undefined) {
    return `${named.get(column.toLowerCase()) ?? "Value"} | null`;
  }
  const [, among] = smallestOrLargest.exec(expression) ?? [];

  if (among !== undefined) {
    return typeOfExpression(among, named);
  }
  const [, inside] = orElse.exec(expression) ?? [];

  if (inside !== undefined) {
    const types = inBrackets(inside).map((each) => typeOfExpression(each, named));
    const kinds = new Set(types.flatMap((type) => type.split(" | ")));

    const mayBeNull = types.every((type) => type.endsWith("null"));
    kinds.delete("null");

    return kinds.has("Value") ? "Value" : [...kinds, ...(mayBeNull ? ["null"] : [])].join(" | ");
  }

  return alwaysNumbers.test(expression)
    ? "number"
    : numbers.test(expression)
      ? "number | null"
      : texts.test(expression)
        ? "string | null"
        : "Value";
};

const fromTable = /\b((?:left\s+(?:outer\s+)?)?)(?:from|join)\s+(\w+)/gi;
const gathers = /\b(?:count|sum|total|avg|min|max|group_concat|string_agg|json_group_\w+)\s*~/i;

const alwaysThere = (sql: string) => {
  const outer = outermost(sql);
  const grouped = /\bgroup\s+by\b/i.test(outer) || /\bover\b/i.test(outer);

  if (/\b(?:right|full|union|intersect|except)\b/i.test(sql) || (gathers.test(outer) && !grouped)) {
    return () => false;
  }
  if (!/\bleft\b/i.test(sql)) {
    return () => true;
  }
  const everywhere = [...sql.matchAll(fromTable)].map(([, , table = ""]) => table.toLowerCase());
  const optional = new Set(
    [...outer.matchAll(fromTable)].flatMap(([, left = "", table = ""]) =>
      left === "" ? [] : [table.toLowerCase()],
    ),
  );
  const outside = new Set(
    [...outer.matchAll(fromTable)].map(([, , table = ""]) => table.toLowerCase()),
  );

  return (table: string) =>
    outside.has(table) &&
    !optional.has(table) &&
    everywhere.filter((each) => each === table).length === 1;
};

const lookups = /(?:,|\bselect|\bdistinct)\s*\(\s*select\b/gi;
const isLookup = (written: string) => /^\(\s*select\b/i.test(written);

export const columnsOf = (
  statement: ReturnType<DatabaseSync["prepare"]>,
  sql: string,
  { filled, named }: Tables,
): ReadonlyArray<Column> => {
  const code = withoutNamesQuoted(sql);
  const columns = statement.columns();
  const all = selected(code);
  const written = all.length === columns.length ? all : [];
  const hidden = [...code.matchAll(lookups)].length - written.filter(isLookup).length;
  const there = hidden > 0 ? () => false : alwaysThere(code);

  return columns.map(({ name, table, column, type }, index) => {
    if (column === null || table === null) {
      const expression = written[index];

      return {
        name,
        type: expression === undefined ? "Value" : typeOfExpression(expression, named),
      };
    }
    const sure =
      filled.has(`${table}.${column}`) &&
      there(table.toLowerCase()) &&
      !isLookup(written[index] ?? "");

    return { name, type: `${jsTypes[type ?? ""] ?? "Value"}${sure ? "" : " | null"}` };
  });
};
