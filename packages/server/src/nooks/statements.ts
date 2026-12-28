import { constants, DatabaseSync } from "node:sqlite";

import type { Node } from "acorn";

import { messageOf, reading, writing } from "./calling.ts";
import { columnsOf, readTables, withoutQuoted } from "./row-types.ts";
import {
  everyNode,
  hasDefaultExport,
  isNode,
  lineOf,
  problemsInSource,
  readSource,
} from "./source.ts";

export type Statements = {
  readonly blocked: ReadonlyArray<string>;
  readonly problems: ReadonlyArray<string>;
  readonly types: string;
};

const looksLikeSql = /^\s*(select|insert|update|delete|replace|with)\s/i;

type Found = {
  readonly sql: string;
  readonly line: number;
  readonly whole: boolean;
  readonly given: boolean;
  readonly onlyReads: boolean;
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

const calledWith = (node: Node) =>
  node.type === "CallExpression" && "arguments" in node && Array.isArray(node.arguments)
    ? node.arguments.filter(isNode)
    : [];

const nameOf = (node: Node) => {
  const callee = "callee" in node ? node.callee : undefined;
  const named = isNode(callee) && "property" in callee ? callee.property : callee;

  return isNode(named) && "name" in named ? named.name : undefined;
};

const statementsIn = (tree: Node): ReadonlyArray<Found> => {
  const found: Array<Found> = [];
  const parts = new Set<Node>();
  const given = new Set<Node>();
  const reading = new Set<Node>();

  everyNode(tree, (node) => {
    const [first, ...others] = calledWith(node);
    const name = nameOf(node);

    if (node.type === "BinaryExpression" && "left" in node && "right" in node) {
      [node.left, node.right].filter(isNode).forEach((side) => parts.add(side));
    }
    if (name === "all" || name === "run") {
      everyNode(first, (inside) => given.add(inside));
    }
    if (name === "query") {
      everyNode(others, (inside) => reading.add(inside));
    }
  });
  everyNode(tree, (node) => {
    const text = textOf(node);

    if (text !== undefined && (given.has(node) || looksLikeSql.test(withoutQuoted(text.text)))) {
      found.push({
        sql: text.text,
        line: lineOf(node),
        whole: text.whole && !parts.has(node),
        given: given.has(node),
        onlyReads: reading.has(node),
      });
    }
  });

  return found;
};

const tablesOf = (database: DatabaseSync) =>
  database
    .prepare(
      `select name, strict from pragma_table_list
       where schema = 'main' and type = 'table' and name not like 'sqlite~_%' escape '~'`,
    )
    .all()
    .map(({ name, strict }) => ({ name: String(name), strict: strict === 1 }));

const blobsIn = (database: DatabaseSync, table: string) =>
  database
    .prepare("select name from pragma_table_info(?) where upper(type) = 'BLOB'")
    .all(table)
    .map(
      ({ name }) =>
        `migrations: ${table}.${String(name)} is a blob, which functions can't use. Make it text.`,
    );

const shortened = (sql: string) => sql.replaceAll(/\s+/g, " ").trim().slice(0, 90);

const modules = ["nook", "preact", "preact/hooks"];

export const readStatements = (file: string, code: string, page: string): Statements => {
  const source = readSource("functions.ts", code);
  const pageSource = readSource("page.tsx", page);
  const blocked = [
    ...problemsInSource("functions.ts", source, []),
    ...problemsInSource("page.tsx", pageSource, modules),
  ];

  using database = new DatabaseSync(file, { readOnly: true });
  const tables = tablesOf(database);
  const known = readTables(database);
  const problems = [
    ...tables
      .filter(({ strict }) => !strict)
      .map(({ name }) => `migrations: the table ${name} isn't strict. End it with ") strict;"`),
    ...tables.flatMap(({ name }) => blobsIn(database, name)),
    ...(hasDefaultExport(pageSource)
      ? []
      : ["page.tsx has to export its page: export default function App() { … }"]),
  ];
  const types = new Map<string, string>();
  let allowed: ReadonlySet<number> = reading;

  database.setAuthorizer((action) =>
    allowed.has(action) ? constants.SQLITE_OK : constants.SQLITE_DENY,
  );

  for (const { sql, line, whole, given, onlyReads } of statementsIn(source.tree)) {
    const at = `functions.ts line ${line}`;

    if (!whole) {
      if (given) {
        problems.push(
          `${at}: SQL has to be one plain string, with ? for values, never put together from pieces.`,
        );
      }
      continue;
    }
    const bare = withoutQuoted(sql);
    const values = Array.from(bare.matchAll(/\?/g), () => "Value").join(", ");
    allowed = onlyReads ? reading : writing;

    try {
      const statement = database.prepare(sql);
      const columns = columnsOf(statement, sql, known);
      const twice = columns.find(
        ({ name }, index) => columns.findIndex((each) => each.name === name) !== index,
      );
      const row = columns.map(({ name, type }) => `${JSON.stringify(name)}: ${type}`).join("; ");

      types.set(sql, `{ row: { ${row} }; values: [${values}] }`);
      if (/\?\d|[:@$][a-z_]/i.test(bare)) {
        problems.push(`${at}: use plain ? for values.`);
      }
      if (sql.trim().length > statement.sourceSQL.trim().length) {
        problems.push(`${at}: only one statement at a time. Call db again for the next one.`);
      }
      if (twice !== undefined) {
        problems.push(
          `${at}: two columns are called ${twice.name}, so one would be lost. Name them with "as".`,
        );
      }
    } catch (error) {
      if (given) {
        types.set(sql, "{ row: any; values: Value[] }");
        problems.push(`${at}: ${messageOf(error)}, in "${shortened(sql)}"`);
      }
    }
  }
  const entries = [...types].map(([sql, type]) => `  ${JSON.stringify(sql)}: ${type};\n`);

  return { blocked, problems, types: `interface Statements {\n${entries.join("")}}\n` };
};
