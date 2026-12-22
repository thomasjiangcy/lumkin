import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  type CallToolResult,
  CallToolResultSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { Clock, Context, Data, Effect, Layer, Option, Redacted, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { version } from "#version.ts";

const Added = Schema.Struct({ name: Schema.String, url: Schema.String });

export type Server = {
  readonly name: string;
  readonly url: string;
  readonly account: string | null;
};

export class McpFailed extends Data.TaggedError("McpFailed")<{ readonly message: string }> {}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const google = yield* Google;
  const { urls } = yield* GoogleSetup;
  const findAll = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Added,
    execute: () => sql`select name, url from mcp_servers order by created_at, name`,
  });
  const list = Effect.gen(function* () {
    const added = yield* findAll(undefined);
    const accounts = yield* google.accounts;

    return [
      ...added.map((server): Server => ({ ...server, account: null })),
      ...accounts.flatMap((account): ReadonlyArray<Server> => [
        { name: "gmail", url: urls.gmail, account },
        { name: "calendar", url: urls.calendar, account },
      ]),
    ];
  }).pipe(Effect.orDie);

  const tokens = new Map<string, string>();
  const signedIn =
    (account: string): typeof fetch =>
    (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("authorization", `Bearer ${tokens.get(account) ?? ""}`);

      return fetch(input, { ...init, headers });
    };

  const fresh = (account: string) =>
    google.token(account).pipe(
      Effect.mapError(() => new McpFailed({ message: `Couldn't sign in to ${account}.` })),
      Effect.flatMap(
        Option.match({
          onNone: () =>
            new McpFailed({
              message: `Google no longer lets Lumkin into ${account}. The owner can sign in again with connect.`,
            }),
          onSome: (token) => Effect.sync(() => tokens.set(account, Redacted.value(token))),
        }),
      ),
    );

  const clients = new Map<string, Promise<Client>>();
  const listed = new Map<string, ReadonlyArray<Tool>>();

  const keyOf = ({ name, account }: Server) => (account === null ? name : `${name} ${account}`);

  const spanned = ({ name, account }: Server) =>
    account === null ? { "mcp.server": name } : { "mcp.server": name, "mcp.account": account };

  const forget = (key: string, client: Promise<Client>) => {
    if (clients.get(key) === client) {
      clients.delete(key);
      listed.delete(key);
      void client.then((client) => client.close()).catch(() => undefined);
    }
  };

  const clientFor = (server: Server) => {
    const key = keyOf(server);
    const found = clients.get(key);
    if (found !== undefined) {
      return found;
    }

    const client = new Client({ name: "lumkin", version });
    const transport = new StreamableHTTPClientTransport(
      new URL(server.url),
      server.account === null ? {} : { fetch: signedIn(server.account) },
    );
    const connected = client.connect(transport).then(() => client);
    clients.set(key, connected);
    connected.catch(() => forget(key, connected));

    return connected;
  };

  yield* Effect.addFinalizer(() =>
    Effect.promise(() =>
      Promise.allSettled([...clients.values()].map((client) => client.then((c) => c.close()))),
    ),
  );

  const using = <A>(server: Server, use: (client: Client, signal: AbortSignal) => Promise<A>) =>
    Effect.gen(function* () {
      if (server.account !== null) {
        yield* fresh(server.account);
      }

      const client = clientFor(server);

      return yield* Effect.tryPromise({
        try: async (signal) => use(await client, signal),
        catch: (error) => {
          forget(keyOf(server), client);

          return new McpFailed({ message: `${server.name}: ${messageOf(error)}` });
        },
      });
    });

  return McpServers.of({
    list,
    signOut: (account) =>
      Effect.sync(() => {
        tokens.delete(account);
        for (const [key, client] of clients) {
          if (key.endsWith(` ${account}`)) {
            forget(key, client);
          }
        }
      }),
    add: Effect.fn("mcp.add")(function* ({ name, url }) {
      const createdAt = yield* Clock.currentTimeMillis;

      yield* sql`
        insert into mcp_servers (name, url, created_at) values (${name}, ${url}, ${createdAt})
      `.pipe(Effect.orDie);
    }),
    tools: (server) => {
      const known = listed.get(keyOf(server));

      return known !== undefined
        ? Effect.succeed(known)
        : using(server, async (client, signal) => {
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
            Effect.tap((tools) => Effect.sync(() => listed.set(keyOf(server), tools))),
            Effect.withSpan("mcp.tools", { attributes: spanned(server) }),
          );
    },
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
          attributes: { ...spanned(server), "mcp.tool": tool },
        }),
      ),
  });
});

export class McpServers extends Context.Service<
  McpServers,
  {
    readonly list: Effect.Effect<ReadonlyArray<Server>>;
    readonly signOut: (account: string) => Effect.Effect<void>;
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
