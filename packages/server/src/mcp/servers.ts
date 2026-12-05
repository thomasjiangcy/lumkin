import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  type CallToolResult,
  CallToolResultSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { Clock, Context, Data, Effect, Layer, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { version } from "#version.ts";

export const Server = Schema.Struct({ name: Schema.String, url: Schema.String });
export type Server = typeof Server.Type;

export class McpFailed extends Data.TaggedError("McpFailed")<{ readonly message: string }> {}

/** The remote MCP servers the owner connected, and their tools. */
export class McpServers extends Context.Service<
  McpServers,
  {
    readonly list: Effect.Effect<ReadonlyArray<Server>>;
    readonly add: (server: Server) => Effect.Effect<void>;
    readonly tools: (name: string) => Effect.Effect<ReadonlyArray<Tool>, McpFailed>;
    readonly call: (
      name: string,
      tool: string,
      args: Record<string, unknown>,
    ) => Effect.Effect<CallToolResult, McpFailed>;
  }
>()("lumkin/McpServers") {}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const findAll = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Server,
    execute: () => sql`select name, url from mcp_servers order by created_at, name`,
  });
  const list = Effect.orDie(findAll(undefined));

  // One connection per server, made when first needed and kept until it fails.
  const clients = new Map<string, Promise<Client>>();
  // Listed once per connection.
  const listed = new Map<string, ReadonlyArray<Tool>>();

  const forget = (name: string, client: Promise<Client>) => {
    if (clients.get(name) === client) {
      clients.delete(name);
      listed.delete(name);
      void client.then((client) => client.close()).catch(() => undefined);
    }
  };

  const clientFor = ({ name, url }: Server) => {
    const found = clients.get(name);
    if (found !== undefined) {
      return found;
    }

    const client = new Client({ name: "lumkin", version });
    const connected = client
      .connect(new StreamableHTTPClientTransport(new URL(url)))
      .then(() => client);
    clients.set(name, connected);
    connected.catch(() => forget(name, connected));

    return connected;
  };

  yield* Effect.addFinalizer(() =>
    Effect.promise(() =>
      Promise.allSettled([...clients.values()].map((client) => client.then((c) => c.close()))),
    ),
  );

  const using = <A>(name: string, use: (client: Client, signal: AbortSignal) => Promise<A>) =>
    Effect.gen(function* () {
      const server = (yield* list).find((server) => server.name === name);

      if (server === undefined) {
        return yield* new McpFailed({ message: `No MCP server named "${name}" is connected.` });
      }

      const client = clientFor(server);

      return yield* Effect.tryPromise({
        try: async (signal) => use(await client, signal),
        catch: (error) => {
          forget(name, client);

          return new McpFailed({ message: `${name}: ${messageOf(error)}` });
        },
      });
    });

  return McpServers.of({
    list,
    add: Effect.fn("mcp.add")(function* ({ name, url }) {
      const createdAt = yield* Clock.currentTimeMillis;

      yield* sql`
        insert into mcp_servers (name, url, created_at) values (${name}, ${url}, ${createdAt})
      `.pipe(Effect.orDie);
    }),
    tools: (name) => {
      const known = listed.get(name);

      return known !== undefined
        ? Effect.succeed(known)
        : using(name, async (client, signal) => {
            const tools: Array<Tool> = [];
            let cursor: string | undefined;

            do {
              const page = await client.listTools(cursor === undefined ? {} : { cursor }, {
                signal,
              });
              tools.push(...page.tools);
              cursor = page.nextCursor;
            } while (cursor !== undefined);

            return tools;
          }).pipe(
            Effect.tap((tools) => Effect.sync(() => listed.set(name, tools))),
            Effect.withSpan("mcp.tools", { attributes: { "mcp.server": name } }),
          );
    },
    call: (name, tool, args) =>
      using(name, async (client, signal) => {
        const result = CallToolResultSchema.safeParse(
          await client.callTool({ name: tool, arguments: args }, undefined, { signal }),
        );

        if (!result.success) {
          throw new Error(`${tool} returned a result in a form Lumkin can't read.`);
        }

        return result.data;
      }).pipe(
        Effect.withSpan("mcp.call", { attributes: { "mcp.server": name, "mcp.tool": tool } }),
      ),
  });
});

export const layer = Layer.effect(McpServers, make);
