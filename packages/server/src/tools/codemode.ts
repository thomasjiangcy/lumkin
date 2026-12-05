import {
  renderToolSignature,
  toCodemodeIdentifier,
} from "@earendil-works/pi-codemode/declarations";
import type { CallToolResult, Tool as McpTool } from "@modelcontextprotocol/sdk/types.js";
import { Array as Arr, Duration, Effect, Result, Schema } from "effect";

import { CallFailed, runScript, type ScriptFunction } from "#codemode/run.ts";
import { McpServers, type Server } from "#mcp/servers.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

// A server that's down is asked again on every step, so it mustn't hold each one up for long.
const listingLasts = Duration.seconds(10);

// A server signed in to with several accounts is one service, whose functions take the account.
type Service = {
  readonly namespace: string;
  readonly servers: ReadonlyArray<Server>;
  readonly accounts: ReadonlyArray<string>;
  readonly tools: Result.Result<ReadonlyArray<McpTool>, string>;
};

const services = Effect.gen(function* () {
  const servers = yield* McpServers;
  const byName = Arr.groupBy(yield* servers.list, ({ name }) => name);

  return yield* Effect.forEach(
    Object.values(byName),
    (same) =>
      servers.tools(same[0]).pipe(
        Effect.timeout(listingLasts),
        Effect.mapError((error) =>
          error._tag === "TimeoutError" ? "It didn't answer in time." : error.message,
        ),
        Effect.result,
        Effect.map((tools): Service => ({
          namespace: toCodemodeIdentifier(same[0].name),
          servers: same,
          accounts: same.flatMap(({ account }) => (account === null ? [] : [account])),
          tools,
        })),
      ),
    { concurrency: "unbounded" },
  );
});

const firstLine = (description: string | undefined) => {
  const line = description?.trim().split("\n")[0] ?? "";
  return line.length > 160 ? `${line.slice(0, 159)}…` : line;
};

/** What the model is told is connected, for the instructions. Empty when nothing is. */
export const servicesIndex = Effect.map(services, (found) =>
  found.length === 0
    ? ""
    : [
        "# Connected services",
        'Use them in a script with the codemode tool. docs("<service>") returns a service\'s full signatures.',
        ...found.map(({ namespace, accounts, tools }) =>
          Result.match(tools, {
            onFailure: (message) => `## ${namespace}\n[Couldn't list what it does: ${message}]`,
            onSuccess: (tools) =>
              [
                `## ${namespace}`,
                ...(accounts.length === 0
                  ? []
                  : [`As ${accounts.join(" or ")}. Each function takes the account.`]),
                ...tools.map(
                  ({ name, description }) =>
                    `- ${toCodemodeIdentifier(name)}: ${firstLine(description)}`,
                ),
              ].join("\n"),
          }),
        ),
      ].join("\n\n"),
);

// Without an output schema, a call gives back the text the tool returned.
const withAccount = (
  { properties, required, ...schema }: McpTool["inputSchema"],
  accounts: ReadonlyArray<string>,
) =>
  accounts.length === 0
    ? { properties, required, ...schema }
    : {
        ...schema,
        properties: {
          account: { type: "string", enum: accounts, description: "Which account to use." },
          ...properties,
        },
        required: accounts.length === 1 ? required : ["account", ...(required ?? [])],
      };

const signature = (
  { name, description, inputSchema, outputSchema }: McpTool,
  accounts: ReadonlyArray<string>,
) => {
  const comment = description?.trim()
    ? `  /**\n${description
        .trim()
        .replaceAll("*/", "*\\/")
        .split("\n")
        .map((line) => `   * ${line}`.trimEnd())
        .join("\n")}\n   */\n`
    : "";

  return `${comment}  ${renderToolSignature({
    name,
    inputSchema: withAccount(inputSchema, accounts),
    outputSchema: outputSchema ?? { type: "string" },
  })}`;
};

const docs =
  (found: ReadonlyArray<Service>): ScriptFunction =>
  (args) => {
    const [namespace, member] = typeof args === "string" ? args.split(".") : [];
    const service = found.find((service) => service.namespace === namespace);
    const connected = found.map(({ namespace }) => namespace).join(", ") || "nothing";

    if (service === undefined) {
      return Effect.fail(
        new CallFailed({ message: `No service named ${String(args)}. Connected: ${connected}.` }),
      );
    }
    if (Result.isFailure(service.tools)) {
      return Effect.fail(new CallFailed({ message: service.tools.failure }));
    }

    const tools = service.tools.success.filter(
      ({ name }) => member === undefined || toCodemodeIdentifier(name) === member,
    );

    return tools.length === 0
      ? Effect.fail(new CallFailed({ message: `${namespace} has no ${member}.` }))
      : Effect.succeed(
          `declare const ${namespace}: {\n${tools.map((tool) => signature(tool, service.accounts)).join("\n")}\n};`,
        );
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

// The server for the account asked for, or why there isn't one.
const serverFor = ({ servers, accounts }: Service, account: unknown): Server | string => {
  const found =
    accounts.length === 0 || (account === undefined && servers.length === 1)
      ? servers[0]
      : servers.find((server) => server.account === account);

  if (found !== undefined) {
    return found;
  }

  return account === undefined
    ? `Say which account: ${accounts.join(" or ")}.`
    : `${typeof account === "string" ? account : JSON.stringify(account)} isn't connected. Connected: ${accounts.join(", ")}.`;
};

const caller =
  (servers: McpServers["Service"], service: Service, tool: string): ScriptFunction =>
  (args) => {
    if (!isArguments(args)) {
      return Effect.fail(new CallFailed({ message: "Give it one object of arguments." }));
    }

    const { account, ...rest } = args;
    const server = serverFor(service, account);

    return typeof server === "string"
      ? Effect.fail(new CallFailed({ message: server }))
      : servers.call(server, tool, service.accounts.length === 0 ? args : rest).pipe(
          Effect.mapError(({ message }) => new CallFailed({ message })),
          Effect.flatMap(returned),
        );
  };

const functionsFor = (
  servers: McpServers["Service"],
  found: ReadonlyArray<Service>,
): Record<string, ScriptFunction> =>
  Object.fromEntries([
    ["docs", docs(found)],
    ...found.flatMap((service) =>
      Result.isSuccess(service.tools)
        ? service.tools.success.map(({ name }) => [
            `${service.namespace}.${toCodemodeIdentifier(name)}`,
            caller(servers, service, name),
          ])
        : [],
    ),
  ]);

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

export const codemode = makeTool({
  name: "codemode",
  description:
    'Runs a TypeScript script that uses the connected services listed in your instructions. Each service is an object whose functions take one object of arguments and return a promise, such as `await gmail.search_threads({ query: "from:ana" })`; use Promise.all to run several at once. `await docs("gmail")` or `await docs("gmail.search_threads")` returns full signatures: read them before using a function. You get back what the script logs with console.log and what it returns, so keep both to what you need. Scripts can\'t reach the network, files or anything but these services.',
  parameters: Schema.Struct({
    code: Schema.String.annotate({
      description: "The body of an async function, so await and return work at the top level.",
    }),
  }),
  replay: "unsafe",
  run: ({ code }) =>
    Effect.gen(function* () {
      const servers = yield* McpServers;
      const ran = yield* runScript(code, functionsFor(servers, yield* services)).pipe(
        Effect.mapError(
          ({ message, output }) =>
            new ToolFailed({ message: [...output, `[The script failed: ${message}]`].join("\n") }),
        ),
      );
      const result = shown(ran);

      return text(result === "" ? "[The script logged and returned nothing.]" : result);
    }),
});
