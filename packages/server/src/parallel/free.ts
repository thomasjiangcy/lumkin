import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { Effect, Schema } from "effect";

import { version } from "#version.ts";
import { RanOut, type Request, SearchFailed } from "#search/search.ts";
import { foundFrom, Results } from "./keyed.ts";

const Answer = Schema.fromJsonString(Results);

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const freeSearch = (url: string) =>
  Effect.gen(function* () {
    let client: Promise<Client> | undefined;

    const connected = () => {
      if (client === undefined) {
        const fresh = new Client({ name: "lumkin", version });
        const started = fresh
          .connect(new StreamableHTTPClientTransport(new URL(url)))
          .then(() => fresh);
        client = started;
        started.catch(() => forget(started));
      }
      return client;
    };

    const forget = (gone: Promise<Client>) => {
      if (client === gone) {
        client = undefined;
        void gone.then((gone) => gone.close()).catch(() => undefined);
      }
    };

    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        await client?.then((client) => client.close()).catch(() => undefined);
      }),
    );

    return ({ objective, queries }: Request) =>
      Effect.tryPromise({
        try: async (signal) => {
          const using = connected();
          const result = await using
            .then((client) =>
              client.callTool(
                { name: "web_search", arguments: { objective, search_queries: queries } },
                CallToolResultSchema,
                { signal },
              ),
            )
            .catch((error: unknown) => {
              forget(using);
              throw error;
            });

          return CallToolResultSchema.parse(result);
        },
        catch: (error) =>
          error instanceof StreamableHTTPError && error.code === 429
            ? new RanOut()
            : new SearchFailed({
                message: `Couldn't reach the search service: ${messageOf(error)}`,
              }),
      }).pipe(
        Effect.flatMap((result) => {
          const [first] = result.content;
          const text = first?.type === "text" ? first.text : "";

          return result.isError === true
            ? Effect.fail(
                new SearchFailed({ message: `The search service couldn't search: ${text}` }),
              )
            : Schema.decodeEffect(Answer)(text).pipe(
                Effect.map(({ results }) => results.map(foundFrom)),
                Effect.mapError(
                  (error) =>
                    new SearchFailed({
                      message: `The search service answered in a way Lumkin can't read: ${error.message}`,
                    }),
                ),
              );
        }),
        Effect.withSpan("search.parallelFree"),
      );
  });
