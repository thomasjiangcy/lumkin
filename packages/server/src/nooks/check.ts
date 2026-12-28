import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import * as sea from "node:sea";

import { Effect, FileSystem, Result, Schema } from "effect";

import { runtime, unpacked } from "#unpacked.ts";
import { NookFunction } from "./functions.ts";
import type { Look, Offer } from "./look.ts";
import { readLook } from "./look.ts";
import { isMigration, migrationsIn } from "./migrating.ts";
import { type AskNook, NookProcesses } from "./processes.ts";
import { problemsInStyles, usesEmoji } from "./style.ts";
import { runTool } from "./tools.ts";

export type Files = Readonly<Record<string, string>>;

export type SampleCall = { readonly name: string; readonly input: Schema.Json };

export type SampleResult = SampleCall &
  ({ readonly returned: Schema.Json } | { readonly failed: string });

export type Built = {
  readonly program: string;
  readonly functions: ReadonlyArray<NookFunction>;
  readonly page: string;
  readonly look: Look;
};

export type Checked = {
  readonly problems: ReadonlyArray<string>;
  readonly built: Built | undefined;
  readonly results: ReadonlyArray<SampleResult>;
};

const longestFile = 200_000;
const needed = ["functions.ts", "page.tsx", "page.css", "look.json"];
const known = new Set([...needed, "notes.md"]);

const Functions = Schema.fromJsonString(Schema.Array(NookFunction));
const Read = Schema.fromJsonString(
  Schema.Struct({
    blocked: Schema.Array(Schema.String),
    problems: Schema.Array(Schema.String),
    types: Schema.String,
  }),
);
const Linted = Schema.fromJsonString(
  Schema.Struct({
    diagnostics: Schema.Array(
      Schema.Struct({
        message: Schema.String,
        code: Schema.optionalKey(Schema.String),
        help: Schema.optionalKey(Schema.String),
        filename: Schema.String,
        labels: Schema.Array(
          Schema.Struct({ span: Schema.Struct({ line: Schema.Int, column: Schema.Int }) }),
        ),
      }),
    ),
  }),
);

const typesFolder = Effect.flatMap(runtime, (directory) =>
  Effect.promise(async () =>
    sea.isSea()
      ? join(await unpacked(directory, "nook-tools"), "types")
      : join(import.meta.dirname, "../../../nook/dist/types"),
  ),
);

const problemsInFiles = (files: Files) => {
  const missing = needed.filter((path) => files[path] === undefined);
  const migrations = migrationsIn(files);

  return [
    ...missing.map((path) => `${path} is missing.`),
    ...Object.entries(files).flatMap(([path, text]) =>
      text.length > longestFile ? [`${path} is longer than ${longestFile / 1000} KB.`] : [],
    ),
    ...Object.keys(files).flatMap((path) => {
      if (known.has(path) || isMigration(path)) {
        return [];
      }
      return path.startsWith("migrations/")
        ? [`${path} should be named like migrations/0001.sql.`]
        : [`${path} isn't part of a nook. Delete it, or put what it does in page.tsx.`];
    }),
    ...(migrations.length === 0 ? ["migrations/0001.sql is missing."] : []),
    ...migrations.flatMap(({ name }, index) => {
      const expected = `${String(index + 1).padStart(4, "0")}.sql`;

      return name === expected
        ? []
        : [`migrations/${name} should be ${expected}, as they're numbered in order.`];
    }),
  ];
};

const problemsInPublished = (files: Files, published: Files) =>
  migrationsIn(published).flatMap(({ name, sql }) =>
    files[`migrations/${name}`] === sql
      ? []
      : [`migrations/${name} was published before, so it can't change. Add a new file.`],
  );

const notThere = (names: ReadonlyArray<string>, message: string) =>
  names.map((name) => ({ name, message }));

const lintRules = JSON.stringify({
  plugins: ["react", "jsx-a11y", "typescript"],
  categories: { correctness: "error" },
  rules: {
    "react/rules-of-hooks": "error",
    "react/exhaustive-deps": "error",
    "react/no-unknown-property": "off",
    "react/react-in-jsx-scope": "off",
    "react/globals": "off",
    "react/no-danger": "error",
    "jsx-a11y/prefer-tag-over-role": "off",
    "jsx-a11y/no-autofocus": "error",
    "no-unused-vars": "off",
    "typescript/no-explicit-any": "error",
    "typescript/ban-ts-comment": "error",
  },
  env: { browser: true, es2024: true },
  overrides: [
    {
      files: ["functions.ts"],
      rules: {
        "no-restricted-globals": [
          "error",
          ...notThere(["Intl", "fetch", "setTimeout", "console"], "It isn't there in functions."),
        ],
      },
    },
    {
      files: ["page.tsx"],
      rules: {
        "no-restricted-globals": [
          "error",
          ...notThere(
            `fetch localStorage sessionStorage indexedDB alert confirm prompt history location
            open postMessage parent top`.split(/\s+/),
            "It doesn't work in a nook. Use what comes from nook.",
          ),
        ],
      },
    },
  ],
});

const compilerOptions = {
  strict: true,
  target: "es2024",
  module: "commonjs",
  moduleResolution: "bundler",
  types: [],
  skipLibCheck: true,
  noEmitOnError: false,
  noFallthroughCasesInSwitch: true,
  noUnusedLocals: true,
  pretty: false,
};

const projects = (types: string) => {
  const globals = [join(types, "globals.d.ts"), "statements.d.ts"];

  return {
    "functions.json": JSON.stringify({
      compilerOptions: { ...compilerOptions, lib: ["es2024"], outDir: "functions" },
      files: [...globals, "functions.ts"],
    }),
    "page.json": JSON.stringify({
      compilerOptions: {
        ...compilerOptions,
        lib: ["es2024", "dom", "dom.iterable"],
        outDir: "page",
        jsx: "react-jsx",
        jsxImportSource: "preact",
        paths: {
          nook: [join(types, "nook.d.ts")],
          "nook/functions": ["./functions.ts"],
          preact: [join(types, "node_modules/preact/src/index.d.ts")],
          "preact/hooks": [join(types, "node_modules/preact/hooks/src/index.d.ts")],
          "preact/jsx-runtime": [join(types, "node_modules/preact/jsx-runtime/src/index.d.ts")],
        },
      },
      files: [...globals, join(types, "icons.d.ts"), "page.tsx"],
    }),
  };
};

const write = (folder: string, files: Files) =>
  Effect.promise(async () => {
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(folder, path)), { recursive: true });
      await writeFile(join(folder, path), text);
    }
  });

const read = (file: string) => Effect.promise(() => readFile(file, "utf8").catch(() => undefined));

const nearby = (files: Files, path: string, line: number, column: number) => {
  const text = files[path]?.split("\n")[line - 1] ?? "";

  return text.length > 160
    ? `\n    near: ${text.slice(Math.max(0, column - 30), column + 70)}`
    : "";
};

const typeProblems = (output: string, path: string, elsewhere: string, files: Files) =>
  output
    .split(/\n(?=\S)/)
    .filter((problem) => problem.includes("error TS") && !problem.startsWith(`${elsewhere}(`))
    .map((problem) => {
      const [, line = 0, column = 0] = /^[\w.]+\((\d+),(\d+)\)/.exec(problem) ?? [];
      const said = problem
        .trimEnd()
        .replaceAll("keyof Statements'", "keyof Statements' (SQL has to be one plain string)");

      return `${said}${nearby(files, path, Number(line), Number(column))}`;
    });

const lintProblems = (output: string, files: Files) =>
  Result.match(Schema.decodeUnknownResult(Linted)(output), {
    onFailure: () => undefined,
    onSuccess: ({ diagnostics }) =>
      diagnostics.map(({ message, code = "", help, filename, labels }) => {
        const { line, column } = labels[0]?.span ?? { line: 0, column: 0 };
        const said = [message, help, code === "" ? undefined : `(${code})`].filter(Boolean);

        return `${filename}(${line},${column}): ${said.join(" ")}${nearby(files, filename, line, column)}`;
      }),
  });

const refusal = <A, E extends { readonly message: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.result(Effect.mapError(effect, ({ message }) => message));

const callsOn = (
  ask: AskNook,
  built: Pick<Built, "program" | "functions">,
  calls: ReadonlyArray<SampleCall>,
  asker: { readonly callerId: string; readonly today: string },
) =>
  Effect.forEach(
    calls,
    Effect.fnUntraced(function* (each) {
      const called = built.functions.find(({ name }) => name === each.name);

      if (called === undefined) {
        return { ...each, failed: `There's no function called ${each.name}.` };
      }
      const answer = yield* refusal(
        ask({
          type: "call",
          call: {
            program: built.program,
            called,
            input: each.input,
            caller: { id: asker.callerId, through: "lumkin" },
            today: asker.today,
          },
        }),
      );

      return Result.match(answer, {
        onFailure: (failed): SampleResult => ({ ...each, failed }),
        onSuccess: (json): SampleResult => ({ ...each, returned: JSON.parse(json) }),
      });
    }),
  );

const stopped = (problems: ReadonlyArray<string>): Checked => ({
  problems,
  built: undefined,
  results: [],
});

export const checkNook = Effect.fn("nooks.check")(function* ({
  files,
  published = () => Effect.succeed({}),
  offer,
  data,
  calls = [],
  callerId,
  today,
}: {
  readonly files: Files;
  readonly published?: (dataVersion: number) => Effect.Effect<Files>;
  readonly offer?: Offer | undefined;
  readonly data: { readonly from: string; readonly to: string };
  readonly calls?: ReadonlyArray<SampleCall>;
  readonly callerId: string;
  readonly today: string;
}) {
  const wrong = problemsInFiles(files);

  if (wrong.length > 0) {
    return stopped(wrong);
  }
  const { using } = yield* NookProcesses;
  const { "functions.ts": functionsTs = "", "page.tsx": pageTsx = "" } = files;

  return yield* using(data.to, (ask) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = yield* fs.makeTempDirectoryScoped();
      const version = Number(yield* ask({ type: "copy", ...data }));
      const before = yield* published(version);
      const changed = problemsInPublished(files, before);

      if (changed.length > 0) {
        return stopped(changed);
      }
      const migrations = migrationsIn(files).slice(migrationsIn(before).length);
      const migrated = yield* refusal(ask({ type: "migrate", migrations, version }));

      if (Result.isFailure(migrated)) {
        return stopped([migrated.failure]);
      }
      const statements = yield* refusal(
        ask({ type: "read-statements", code: functionsTs, page: pageTsx }),
      );

      if (Result.isFailure(statements)) {
        return stopped([statements.failure]);
      }
      const sql = Schema.decodeUnknownSync(Read)(statements.success);

      if (sql.blocked.length > 0) {
        return stopped([...sql.blocked, ...sql.problems]);
      }

      yield* write(folder, {
        "functions.ts": functionsTs,
        "page.tsx": pageTsx,
        "statements.d.ts": sql.types,
        "oxlint.json": lintRules,
        ...projects(yield* typesFolder),
      });
      const [functionTypes, pageTypes, linted] = yield* Effect.all(
        [
          runTool("tsrs", ["-p", "functions.json"], folder),
          runTool("tsrs", ["-p", "page.json"], folder),
          runTool(
            "oxlint",
            ["-c", "oxlint.json", "-f", "json", "functions.ts", "page.tsx"],
            folder,
          ),
        ],
        { concurrency: "unbounded" },
      );
      const program = yield* read(join(folder, "functions/functions.js"));
      const page = yield* read(join(folder, "page/page.js"));
      const lint = lintProblems(linted, files);
      const look = readLook(files["look.json"] ?? "", offer);

      if (lint === undefined) {
        yield* Effect.logWarning(`A nook's code couldn't be linted: ${linted.trim()}`);
      }
      const problems = [
        ...Result.match(look, { onFailure: (problem) => [problem], onSuccess: () => [] }),
        ...sql.problems,
        ...typeProblems(functionTypes, "functions.ts", "page.tsx", files),
        ...typeProblems(pageTypes, "page.tsx", "functions.ts", files),
        ...(lint ?? []),
        ...problemsInStyles(files["page.css"] ?? ""),
        ...(usesEmoji(pageTsx) ? ["page.tsx uses emoji. Use an Icon or draw it."] : []),
      ];

      if (program === undefined || page === undefined) {
        return stopped(
          problems.length > 0
            ? problems
            : [`It couldn't be compiled. ${functionTypes} ${pageTypes}`.trim()],
        );
      }
      const described = yield* refusal(ask({ type: "describe", program }));

      if (Result.isFailure(described)) {
        return stopped([...problems, `functions.ts: ${described.failure}`]);
      }
      const functions = Schema.decodeUnknownSync(Functions)(described.success);
      const results = yield* callsOn(ask, { program, functions }, calls, { callerId, today });

      return {
        problems,
        built: Result.isSuccess(look)
          ? { program, functions, page, look: look.success }
          : undefined,
        results,
      };
    }).pipe(Effect.scoped),
  );
});
