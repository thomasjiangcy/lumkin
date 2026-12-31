import {
  renderToolSignature,
  toCodemodeIdentifier,
} from "@earendil-works/pi-codemode/declarations";
import type { CodemodeJsonSchema } from "@earendil-works/pi-codemode";
import type { CallToolResult, Tool as McpTool } from "@modelcontextprotocol/sdk/types.js";
import { Effect, Result, Schema } from "effect";

import type { SqlClient } from "effect/sql";
import { CallFailed, runScript, type ScriptTool } from "#codemode/run.ts";
import { type EmailServices, permissionWords as emailWords } from "#email/services.ts";
import type { Account } from "#connections/accounts.ts";
import { publicUrl } from "#login/public-url.ts";
import type { NookFunction } from "#nooks/functions.ts";
import { documentAccounts, documentTools } from "#documents/tools.ts";
import { type DocumentServices, permissionWords as documentWords } from "#documents/services.ts";
import { emailAccounts, emailTools } from "#email/tools.ts";
import { McpServers, type Server } from "#mcp/servers.ts";
import { aboutNook, callingNook, nooksFor, type ScriptRun } from "#nooks/in-scripts.ts";
import type { Sections } from "#prompt/sections.ts";
import { onOneLine } from "#prompt/tag.ts";
import { ScriptFiles } from "./script-files.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

type Service = {
  readonly namespace: string;
  readonly server: Server;
  readonly tools: Result.Result<ReadonlyArray<McpTool>, string>;
};

const servicesFor = Effect.fnUntraced(function* (readOnly: boolean) {
  const servers = yield* McpServers;

  return yield* Effect.forEach(
    yield* servers.list,
    (server) =>
      servers.tools(server).pipe(
        Effect.mapError((error) => error.message),
        Effect.result,
        Effect.map((tools): Service => ({
          namespace: toCodemodeIdentifier(server.name),
          server,
          tools: Result.map(tools, (tools) =>
            readOnly
              ? tools.filter(({ annotations }) => annotations?.readOnlyHint === true)
              : tools,
          ),
        })),
      ),
    { concurrency: "unbounded" },
  );
});

const firstLine = (description: string | undefined) => {
  const line = description?.trim().split("\n")[0] ?? "";
  return line.length > 160 ? `${line.slice(0, 159)}…` : line;
};

type Described = {
  readonly name: string;
  readonly description?: string | undefined;
  readonly inputSchema: CodemodeJsonSchema;
  readonly outputSchema?: CodemodeJsonSchema | undefined;
};

const signature = (
  namespace: string,
  { name, description, inputSchema, outputSchema }: Described,
) => {
  const comment = (description?.trim() ?? "").split("\n").map((line) => `// ${line}`.trimEnd());
  const rendered = renderToolSignature({
    name,
    inputSchema,
    outputSchema: outputSchema ?? { type: "string" },
  });

  return [...(description?.trim() ? comment : []), `${namespace}.${rendered}`].join("\n");
};

const accountsShown = <Permission extends string>(
  accounts: ReadonlyArray<Account<Permission>>,
  words: Record<Permission, string>,
) =>
  accounts
    .map(({ account, permissions }) => {
      const allowed = permissions.map((permission) => words[permission]).join(", ");

      return `${account} (${allowed === "" ? "nothing allowed yet" : allowed})`;
    })
    .join("; ");

const emailToolsFor = (readOnly: boolean) =>
  readOnly ? emailTools.filter((tool) => tool.readOnly) : emailTools;

const emailItems = (readOnly: boolean) =>
  Effect.map(emailAccounts, (accounts): ReadonlyArray<[string, string]> =>
    accounts.length === 0
      ? []
      : [
          [
            "email",
            `email works with these accounts, for what's in brackets: ${accountsShown(accounts, emailWords)}.`,
          ],
          ...emailToolsFor(readOnly).map((tool): [string, string] => [
            `email.${tool.name}`,
            signature("email", tool),
          ]),
        ],
  );

const documentItems = Effect.map(documentAccounts, (accounts): ReadonlyArray<[string, string]> =>
  accounts.length === 0
    ? []
    : [
        [
          "documents",
          `documents works with these accounts, for what's in brackets: ${accountsShown(accounts, documentWords)}.`,
        ],
        ...documentTools.map((tool): [string, string] => [
          `documents.${tool.name}`,
          signature("documents", tool),
        ]),
      ],
);

const serviceItems = ({ namespace, tools }: Service): ReadonlyArray<[string, string]> =>
  Result.match(tools, {
    onFailure: (message) => [[namespace, `${namespace}: couldn't list its tools: ${message}`]],
    onSuccess: (tools) =>
      tools.map(({ name, description }) => {
        const called = `${namespace}.${toCodemodeIdentifier(name)}`;

        return [called, `${called}: ${firstLine(description)}`];
      }),
  });

const describedIn = (functions: ReadonlyArray<NookFunction>): ReadonlyArray<Described> =>
  functions.map(({ name, description, input }) => ({
    name,
    description: onOneLine(description),
    inputSchema: JSON.parse(JSON.stringify(input), (key, value) =>
      key === "description" && typeof value === "string" ? onOneLine(value) : value,
    ),
    outputSchema: {},
  }));

const hereFor = (run: ScriptRun) =>
  Effect.gen(function* () {
    const services = run.group === undefined ? yield* servicesFor(run.readOnly) : [];
    const nooks = yield* nooksFor(run, new Set(services.map(({ namespace }) => namespace)));

    return {
      nooks,
      services: services.filter(({ namespace }) =>
        nooks.every(({ nook }) => nook.identifier !== namespace),
      ),
    };
  });

type Here = Effect.Success<ReturnType<typeof hereFor>>;

const nookItems = (run: ScriptRun, nooks: Here["nooks"], origin: string) =>
  nooks.flatMap((here): ReadonlyArray<[string, string]> => {
    const { identifier } = here.nook;

    return [
      [identifier, aboutNook(run, here, origin)],
      ...describedIn(here.functions).map((each): [string, string] => [
        `${identifier}.${each.name}`,
        signature(identifier, each),
      ]),
    ];
  });

export const scriptTools = (run: ScriptRun) =>
  Effect.map(
    Effect.all([
      run.group === undefined ? emailItems(run.readOnly) : Effect.succeed([]),
      run.group === undefined ? documentItems : Effect.succeed([]),
      hereFor(run),
      Effect.orDie(publicUrl),
    ]),
    ([email, documents, { services, nooks }, { origin }]): Sections => {
      const items = [
        ...email,
        ...documents,
        ...services.flatMap(serviceItems),
        ...nookItems(run, nooks, origin),
      ];

      return items.length === 0
        ? []
        : [
            {
              name: "Tools for scripts",
              text: 'Call these in a script with the codemode tool. Where only a summary is given, docs("<tool>") in a script returns the full signature.',
              items: Object.fromEntries(items),
            },
          ];
    },
  );

type Documented = {
  readonly namespace: string;
  readonly tools: Result.Result<ReadonlyArray<Described>, string>;
};

const docs =
  (documented: ReadonlyArray<Documented>): ScriptTool =>
  (args) => {
    const [namespace, member] = typeof args === "string" ? args.split(".") : [];
    const found = documented.find((each) => each.namespace === namespace);
    const all = documented.map(({ namespace }) => namespace).join(", ");

    if (found === undefined) {
      return Effect.fail(
        new CallFailed({ message: `Nothing is named ${String(args)}. You have: ${all}.` }),
      );
    }
    if (Result.isFailure(found.tools)) {
      return Effect.fail(new CallFailed({ message: found.tools.failure }));
    }

    const tools = found.tools.success.filter(
      ({ name }) => member === undefined || toCodemodeIdentifier(name) === member,
    );

    return tools.length === 0
      ? Effect.fail(new CallFailed({ message: `${found.namespace} has no ${member}.` }))
      : Effect.succeed(tools.map((tool) => signature(found.namespace, tool)).join("\n"));
  };

const isArguments = Schema.is(Schema.Record(Schema.String, Schema.Unknown));

const returned = (result: CallToolResult) => {
  const said = result.content
    .map((part) => (part.type === "text" ? part.text : `[${part.type} left out]`))
    .join("\n");

  if (result.isError === true) {
    return Effect.fail(new CallFailed({ message: said }));
  }

  return Effect.succeed(result.structuredContent ?? said);
};

const caller =
  (servers: McpServers["Service"], server: Server, tool: string): ScriptTool =>
  (args) =>
    isArguments(args)
      ? servers.call(server, tool, args).pipe(
          Effect.mapError(({ message }) => new CallFailed({ message })),
          Effect.flatMap(returned),
        )
      : Effect.fail(new CallFailed({ message: "Give it one object of arguments." }));

const toolsHere = Effect.fnUntraced(function* (run: ScriptRun, threadId: string) {
  const servers = yield* McpServers;
  const { services: found, nooks } = yield* hereFor(run);
  const email = run.group === undefined ? emailToolsFor(run.readOnly) : [];
  const documents = run.group === undefined ? documentTools : [];
  const context = yield* Effect.context<
    EmailServices | DocumentServices | ScriptFiles | SqlClient.SqlClient
  >();

  return Object.fromEntries<ScriptTool>([
    [
      "docs",
      docs([
        ...(email.length === 0 ? [] : [{ namespace: "email", tools: Result.succeed(email) }]),
        ...(documents.length === 0
          ? []
          : [{ namespace: "documents", tools: Result.succeed(documents) }]),
        ...found,
        ...nooks.map(({ nook, functions }) => ({
          namespace: nook.identifier,
          tools: Result.succeed(describedIn(functions)),
        })),
      ]),
    ],
    ...(yield* Effect.forEach(nooks, ({ nook, functions }) =>
      Effect.forEach(functions, (each) =>
        Effect.map(callingNook(run, nook, each, threadId), (call): [string, ScriptTool] => [
          `${nook.identifier}.${each.name}`,
          call,
        ]),
      ),
    )).flat(),
    ...email.map(({ name, run }): [string, ScriptTool] => [
      `email.${name}`,
      (args) => Effect.provideContext(run(args), context),
    ]),
    ...documents.map(({ name, run }): [string, ScriptTool] => [
      `documents.${name}`,
      (args) => Effect.provideContext(run(args), context),
    ]),
    ...found.flatMap(({ namespace, server, tools }) =>
      Result.isSuccess(tools)
        ? tools.success.map(({ name }): [string, ScriptTool] => [
            `${namespace}.${toCodemodeIdentifier(name)}`,
            caller(servers, server, name),
          ])
        : [],
    ),
  ]);
});

const shown = ({
  output,
  value,
}: {
  readonly output: ReadonlyArray<string>;
  readonly value?: unknown;
}) =>
  [
    ...output,
    ...(value === undefined
      ? []
      : ["[Returned]", typeof value === "string" ? value : JSON.stringify(value, null, 2)]),
  ].join("\n");

const scripts = {
  own: 'Runs a TypeScript script that calls the tools for scripts listed in your instructions, such as those for email. Each takes one object of arguments and returns a promise, such as `await email.search({ from: "ana" })`. Do what you can in one script: use one result in the next call, and Promise.all to run several at once.',
  group:
    "Runs a TypeScript script that calls the tools for scripts listed in your instructions, which are the nooks this group can use. Each takes one object of arguments and returns a promise. Do what you can in one script: use one result in the next call, and Promise.all to run several at once.",
};

export const codemode = (run: ScriptRun) =>
  makeTool({
    name: "codemode",
    description: `${run.group === undefined ? scripts.own : scripts.group} Where only a summary of a tool is listed, \`await docs("group.tool")\` returns its full signature: read it first. You get back what the script logs with console.log and what it returns, so keep both to what you need. Scripts can't reach the network, files or anything but these tools.`,
    parameters: Schema.Struct({
      code: Schema.String.annotate({
        description: "The body of an async function, so await and return work at the top level.",
      }),
    }),
    replay: "unsafe",
    readOnly: run.readOnly,
    run: ({ code }, { threadId }) =>
      Effect.gen(function* () {
        const files = yield* ScriptFiles;
        const ran = yield* runScript(code, yield* toolsHere(run, threadId)).pipe(
          Effect.mapError(
            ({ message, output }) =>
              new ToolFailed({
                message: [...output, `[The script failed: ${message}]`].join("\n"),
              }),
          ),
        );
        const result = shown(ran);

        return [
          ...text(result === "" ? "[The script logged and returned nothing.]" : result),
          ...(yield* files.parts),
        ];
      }).pipe(Effect.provideServiceEffect(ScriptFiles, ScriptFiles.make)),
  });
