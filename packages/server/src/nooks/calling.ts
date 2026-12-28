import { constants, DatabaseSync } from "node:sqlite";

import { Sandbox, SandboxError } from "@earendil-works/djs";
import { JsonSchema, Schema, SchemaIssue, SchemaRepresentation } from "effect";

import { longestWait, migrationsTable, mostPages, openData } from "./data.ts";
import type { Caller, NookFunction } from "./functions.ts";
import { Refused } from "./refused.ts";

export type Call = {
  readonly program: string;
  readonly called: NookFunction;
  readonly input: Schema.Json;
  readonly caller: Caller;
  readonly today: string;
};

const memoryLimit = 64 * 1024 * 1024;
const maxFuel = 8_000_000_000;
const longestValue = 10_000_000;
const longestResult = 1_000_000;

const register = `
  const exports = {};
  const module = { exports };
  const make = (kind) => (spec, run) => ({ kind, spec, run });
  const query = make("query");
  const mutation = make("mutation");
`;

export const reading = new Set<number>([
  constants.SQLITE_SELECT,
  constants.SQLITE_READ,
  constants.SQLITE_RECURSIVE,
  constants.SQLITE_FUNCTION,
]);

export const writing = new Set<number>([
  ...reading,
  constants.SQLITE_INSERT,
  constants.SQLITE_UPDATE,
  constants.SQLITE_DELETE,
]);

const tooMuchMemory = "It used too much memory.";

const areValues = Schema.is(
  Schema.Array(Schema.Union([Schema.String, Schema.Finite, Schema.Null])),
);

const problems: Partial<Record<SandboxError["kind"], string>> = {
  fuel: "It computed for too long.",
  memory: tooMuchMemory,
};

export const messageOf = (error: unknown) => {
  const known = error instanceof SandboxError ? problems[error.kind] : undefined;
  const message = error instanceof Error ? error.message : String(error);

  if (known !== undefined || message === "InternalError: out of memory") {
    return known ?? tooMuchMemory;
  }

  return /not authorized|authorization denied/.test(message)
    ? "Functions can only read and change rows, and a query can only read."
    : message.replace(/^(Uncaught )?Error: /, "");
};

const refusing = <A>(work: () => A) => {
  try {
    return work();
  } catch (error) {
    throw new Refused(messageOf(error));
  }
};

const load = async (program: string) => {
  let database: DatabaseSync | undefined;
  let writes = false;

  const checkTransaction = (opened: DatabaseSync) => {
    if (writes && !opened.isTransaction) {
      throw new Refused("SQL can't end the transaction, so nothing was saved. Don't use rollback.");
    }
  };

  const prepared = ([sql, ...values]: ReadonlyArray<unknown>) => {
    if (database === undefined) {
      throw new Error("db only works while a function is being called.");
    }
    if (typeof sql !== "string" || !areValues(values)) {
      throw new Error("SQL is text, and its values are text, numbers or null.");
    }
    checkTransaction(database);
    const statement = database.prepare(sql);

    if (sql.trim().length > statement.sourceSQL.trim().length) {
      throw new Error("Only one statement at a time. Call db again for the next one.");
    }
    return { statement, values };
  };

  const sandbox = await Sandbox.create({
    jsonBoundary: true,
    memoryLimit,
    maxFuel,
    globals: { lumkin: "db" },
    functions: {
      "db.all": (...args) => {
        const { statement, values } = prepared(args);

        return statement.all(...values);
      },
      "db.run": (...args) => {
        const { statement, values } = prepared(args);
        const { changes, lastInsertRowid } = statement.run(...values);

        return { changes: Number(changes), lastId: Number(lastInsertRowid) };
      },
    },
  });

  try {
    refusing(() => sandbox.run(`${register}\n${program}\n;globalThis.functions = module.exports;`));
  } catch (error) {
    sandbox.dispose();
    throw error;
  }

  return {
    sandbox,
    use: (opened: DatabaseSync, writing: boolean) => {
      database = opened;
      writes = writing;
    },
    checkTransaction,
  };
};

const isFunctions = Schema.is(
  Schema.Array(
    Schema.Struct({
      name: Schema.String,
      kind: Schema.Literals(["query", "mutation"]),
      description: Schema.NonEmptyString,
      input: Schema.Record(Schema.String, Schema.Json),
    }),
  ),
);

export const describe = async (program: string): Promise<ReadonlyArray<NookFunction>> => {
  const { sandbox } = await load(program);

  try {
    const found = refusing(() =>
      sandbox.run(
        `return Object.entries(functions).map(([name, { kind, spec }]) =>
          ({ name, kind, description: spec.description, input: spec.input }))`,
      ),
    );

    if (!isFunctions(found)) {
      throw new Refused(
        "Everything functions.ts exports has to be made with query or mutation, with a description and an input.",
      );
    }
    for (const { name, input } of found) {
      try {
        inputSchema(input);
      } catch (error) {
        throw new Refused(`${name} has an input that can't be used: ${messageOf(error)}`);
      }
    }

    return found;
  } finally {
    sandbox.dispose();
  }
};

const inWords = SchemaIssue.makeFormatterDefault();
const inParts = SchemaIssue.makeFormatterStandardSchemaV1();

const fieldOf = (issue: SchemaIssue.Issue) => {
  const [first] = inParts(issue).issues[0]?.path ?? [];

  return typeof first === "string" ? first : undefined;
};

const inputSchema = (input: NookFunction["input"]) =>
  SchemaRepresentation.fromJsonSchemaDocument(
    JsonSchema.fromSchemaDraft2020_12({ additionalProperties: false, ...input }),
    { patterns: "apply" },
  );

const checkInput = ({ input: schema }: NookFunction, input: Schema.Json) => {
  try {
    Schema.decodeUnknownSync(Schema.toType(inputSchema(schema)), { onExcessProperty: "error" })(
      input,
    );
  } catch (error) {
    const issue = error instanceof Error ? error.cause : undefined;
    const known = SchemaIssue.isIssue(issue);
    const why = known ? inWords(issue) : messageOf(error);

    throw new Refused(
      `The input doesn't fit: ${why.replaceAll(/\s*\n\s*/g, " ")}`,
      known ? fieldOf(issue) : undefined,
    );
  }
};

export const recover = (file: string) => {
  using database = openData(file);

  database.prepare("select count(*) from sqlite_schema").get();
};

export const call = async (file: string, { program, called, input, caller, today }: Call) => {
  checkInput(called, input);

  const writes = called.kind === "mutation";
  const allowed = writes ? writing : reading;
  const { sandbox, use, checkTransaction } = await load(program);

  try {
    using database = new DatabaseSync(file, {
      readOnly: !writes,
      timeout: longestWait,
      limits: { length: longestValue },
    });

    if (writes) {
      database.exec(`pragma max_page_count = ${mostPages}`);
      database.exec("begin immediate");
    }
    database.setAuthorizer((action, table) =>
      allowed.has(action) && table !== migrationsTable
        ? constants.SQLITE_OK
        : constants.SQLITE_DENY,
    );
    use(database, writes);

    const value = refusing(() =>
      sandbox.run("return functions[name].run(input, { db: lumkin, caller, today });", {
        name: called.name,
        input,
        caller,
        today,
      }),
    );
    const returned = JSON.stringify(value ?? null);

    if (returned.length > longestResult) {
      throw new Refused("It returned more than 1 MB. Return less at once.");
    }
    if (writes) {
      checkTransaction(database);
      database.setAuthorizer(null);
      database.exec("commit");
    }

    return returned;
  } finally {
    sandbox.dispose();
  }
};
