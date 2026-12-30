import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  type CallToolResult,
  CallToolResultSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import {
  Clock,
  Context,
  Data,
  Duration,
  Effect,
  Fiber,
  FiberMap,
  Layer,
  Option,
  Schema,
} from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { version } from "#version.ts";

const Added = Schema.Struct({ name: Schema.String, url: Schema.String });

export interface Server {
  readonly name: string;
  readonly url: string;
}

export class McpFailed extends Data.TaggedError("McpFailed")<{ readonly message: string }> {}

const noAnswer = new McpFailed({ message: "It didn't answer in time." });

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const waitsFor = Duration.seconds(10);
const waitsAgainAfter = Duration.minutes(5);
const listingLasts = Duration.minutes(2);

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const findAll = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Added,
    execute: () => sql`select name, url from mcp_servers order by created_at, name`,
  });

  const clients = new Map<string, Promise<Client>>();
  const listed = new Map<string, ReadonlyArray<Tool>>();

  const forget = (key: string, client: Promise<Client>) => {
    if (clients.get(key) === client) {
      clients.delete(key);
      listed.delete(key);
      void client.then((client) => client.close()).catch(() => undefined);
    }
  };

  const clientFor = ({ name, url }: Server) => {
    const found = clients.get(name);
    if (found !== undefined) {
      return found;
    }

    const client = new Client({ name: "lumkin", version });
    const transport = new StreamableHTTPClientTransport(new URL(url));
    const connected = client.connect(transport).then(() => client);
    clients.set(name, connected);
    connected.catch(() => forget(name, connected));

    return connected;
  };

  yield* Effect.addFinalizer(() =>
    Effect.promise(() =>
      Promise.allSettled([...clients.values()].map((client) => client.then((c) => c.close()))),
    ),
  );

  const using = <A>(server: Server, use: (client: Client, signal: AbortSignal) => Promise<A>) =>
    Effect.suspend(() => {
      const client = clientFor(server);

      return Effect.tryPromise({
        try: async (signal) => use(await client, signal),
        catch: (error) => {
          forget(server.name, client);

          return new McpFailed({ message: `${server.name}: ${messageOf(error)}` });
        },
      });
    });

  const listings = yield* FiberMap.make<string, ReadonlyArray<Tool>, McpFailed>();
  const late = new Map<string, number>();

  const listTools = (server: Server) =>
    using(server, async (client, signal) => {
      const tools: Array<Tool> = [];
      let cursor: string | undefined;

      do {
        const page = await client.listTools(cursor === undefined ? {} : { cursor }, { signal });
        tools.push(...page.tools);
        cursor = page.nextCursor;
      } while (cursor !== undefined);

      return tools;
    }).pipe(
      Effect.timeoutOrElse({ duration: listingLasts, orElse: () => Effect.fail(noAnswer) }),
      Effect.tap((tools) =>
        Effect.sync(() => {
          listed.set(server.name, tools);
          late.delete(server.name);
        }),
      ),
      Effect.withSpan("mcp.tools", { attributes: { "mcp.server": server.name } }),
    );

  const listingOf = (server: Server) =>
    Effect.suspend(() =>
      Option.match(FiberMap.getUnsafe(listings, server.name), {
        onNone: () => FiberMap.run(listings, server.name, listTools(server)),
        onSome: Effect.succeed,
      }),
    );

  return McpServers.of({
    list: Effect.orDie(findAll(undefined)),
    add: Effect.fn("mcp.add")(function* ({ name, url }) {
      const createdAt = yield* Clock.currentTimeMillis;

      yield* sql`
        insert into mcp_servers (name, url, created_at) values (${name}, ${url}, ${createdAt})
      `.pipe(Effect.orDie);
    }),
    tools: Effect.fnUntraced(function* (server) {
      const key = server.name;
      const known = listed.get(key);

      if (known !== undefined) {
        return known;
      }
      const now = yield* Clock.currentTimeMillis;
      const lateAt = late.get(key);
      const waits = lateAt === undefined || now - lateAt >= Duration.toMillis(waitsAgainAfter);
      const listing = yield* listingOf(server);

      return yield* Fiber.join(listing).pipe(
        Effect.timeoutOrElse({
          duration: waits ? waitsFor : 0,
          orElse: () => {
            if (waits) {
              late.set(key, now);
            }
            return Effect.fail(noAnswer);
          },
        }),
      );
    }),
    call: (server, tool, args) =>
      using(server, async (client, signal) => {
        const result = CallToolResultSchema.safeParse(
          await client.callTool({ name: tool, arguments: args }, undefined, { signal }),
        );

        if (!result.success) {
          throw new Error(`${tool} returned a result in a form Lumkin can't read.`);
        }

        return result.data;
      }).pipe(
        Effect.withSpan("mcp.call", {
          attributes: { "mcp.server": server.name, "mcp.tool": tool },
        }),
      ),
  });
});

export class McpServers extends Context.Service<
  McpServers,
  {
    readonly list: Effect.Effect<ReadonlyArray<Server>>;
    readonly add: (server: typeof Added.Type) => Effect.Effect<void>;
    readonly tools: (server: Server) => Effect.Effect<ReadonlyArray<Tool>, McpFailed>;
    readonly call: (
      server: Server,
      tool: string,
      args: Record<string, unknown>,
    ) => Effect.Effect<CallToolResult, McpFailed>;
  }
>()("lumkin/McpServers") {
  static readonly layer = Layer.effect(McpServers, make);
}
