import { DatabaseSync } from "node:sqlite";

import { tsPlugin } from "@sveltejs/acorn-typescript";
import { type Node, Parser } from "acorn";

type Column = { readonly name: string; readonly type: string };

export type Statements = {
  readonly problems: ReadonlyArray<string>;
  readonly types: string;
};

const TypeScript = Parser.extend(tsPlugin());
const looksLikeSql = /^\s*(select|insert|update|delete|replace|with)\s/i;

const jsTypes: Readonly<Record<string, string>> = {
  INTEGER: "number",
  INT: "number",
  REAL: "number",
  TEXT: "string",
};

type Found = { readonly sql: string; readonly line: number; readonly whole: boolean };

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value && "start" in value;

const everyNode = (value: unknown, visit: (node: Node) => void): void => {
  if (Array.isArray(value)) {
    value.forEach((each) => everyNode(each, visit));
  } else if (isNode(value)) {
    visit(value);
    Object.values(value).forEach((each) => everyNode(each, visit));
  }
};

const textOf = (node: Node): { readonly text: string; readonly whole: boolean } | undefined => {
  if (node.type === "Literal" && "value" in node && typeof node.value === "string") {
    return { text: node.value, whole: true };
  }
  if (node.type === "TemplateLiteral" && "quasis" in node && Array.isArray(node.quasis)) {
    const quasis: ReadonlyArray<{ readonly value: { readonly cooked?: string } }> = node.quasis;

    return {
      text: quasis.map(({ value }) => value.cooked ?? "").join("?"),
      whole: quasis.length === 1,
    };
  }
  return undefined;
};

const statementsIn = (code: string): ReadonlyArray<Found> => {
  const found: Array<Found> = [];
  const parts = new Set<Node>();
  const tree = TypeScript.parse(code, {
    ecmaVersion: "latest",
    sourceType: "module",
    locations: true,
  });

  everyNode(tree, (node) => {
    if (node.type === "BinaryExpression" && "left" in node && "right" in node) {
      for (const side of [node.left, node.right]) {
        if (isNode(side)) {
          parts.add(side);
        }
      }
    }
  });
  everyNode(tree, (node) => {
    const text = textOf(node);

    if (text !== undefined && looksLikeSql.test(text.text)) {
      found.push({
        sql: text.text,
        line: node.loc?.start.line ?? 0,
        whole: text.whole && !parts.has(node),
      });
    }
  });

  return found;
};

const withoutQuoted = (sql: string) =>
  sql.replaceAll(/'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[\s\S]*?\*\//g, " ");

const tablesOf = (database: DatabaseSync) =>
  database
    .prepare(
      `select name, strict from pragma_table_list
       where schema = 'main' and type = 'table' and name not like 'sqlite~_%' escape '~'`,
    )
    .all()
    .map(({ name, strict }) => ({ name: String(name), strict: strict === 1 }));

const neverNull = (database: DatabaseSync, table: string) =>
  database
    .prepare(`select name from pragma_table_info(?) where "notnull" = 1 or pk > 0`)
    .all(table)
    .map(({ name }) => `${table}.${String(name)}`);

const columnsOf = (
  database: DatabaseSync,
  sql: string,
  filled: ReadonlySet<string>,
): ReadonlyArray<Column> => {
  const first = /\bfrom\s+"?(\w+)/i.exec(sql)?.[1];
  const mayMissRows = /\b(left|right|full)\b[\s\w]*\bjoin\b/i.test(sql);

  return database
    .prepare(sql)
    .columns()
    .map(({ name, table, column, type }) => {
      if (column === null) {
        return { name, type: "any" };
      }
      const sure = filled.has(`${table}.${column}`) && (!mayMissRows || table === first);

      return { name, type: `${jsTypes[type ?? ""] ?? "Value"}${sure ? "" : " | null"}` };
    });
};

const shortened = (sql: string) => sql.replaceAll(/\s+/g, " ").trim().slice(0, 90);

export const readStatements = (file: string, code: string): Statements => {
  using database = new DatabaseSync(file, { readOnly: true });
  const tables = tablesOf(database);
  const filled = new Set(tables.flatMap(({ name }) => neverNull(database, name)));
  const problems = tables
    .filter(({ strict }) => !strict)
    .map(({ name }) => `migrations: the table ${name} isn't strict. End it with ") strict;"`);
  const types = new Map<string, string>();

  for (const { sql, line, whole } of statementsIn(code)) {
    const at = `functions.ts line ${line}`;

    if (!whole) {
      problems.push(
        `${at}: SQL has to be one plain string, with ? for values, never put together from pieces.`,
      );
      continue;
    }
    if (types.has(sql)) {
      continue;
    }
    const bare = withoutQuoted(sql);
    const values = Array.from(bare.matchAll(/\?/g), () => "Value").join(", ");

    if (/\?\d|[:@$][a-z_]/i.test(bare)) {
      problems.push(`${at}: use plain ? for values.`);
    }
    try {
      const columns = columnsOf(database, sql, filled);
      const twice = columns.find(
        ({ name }, index) => columns.findIndex((each) => each.name === name) !== index,
      );

      if (twice !== undefined) {
        problems.push(
          `${at}: two columns are called ${twice.name}, so one would be lost. Name them with "as".`,
        );
      }
      const row = columns.map(({ name, type }) => `${JSON.stringify(name)}: ${type}`).join("; ");
      types.set(sql, `{ row: { ${row} }; values: [${values}] }`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      types.set(sql, "{ row: any; values: Value[] }");
      problems.push(`${at}: ${message}, in "${shortened(sql)}"`);
    }
  }
  const entries = [...types].map(([sql, type]) => `  ${JSON.stringify(sql)}: ${type};\n`);

  return { problems, types: `interface Statements {\n${entries.join("")}}\n` };
};
