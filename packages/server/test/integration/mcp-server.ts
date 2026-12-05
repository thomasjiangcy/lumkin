import { createServer, type IncomingMessage } from "node:http";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Effect } from "effect";

/**
 * A remote MCP server, as the SDK serves one, keeping no sessions. `serve` makes the server for
 * each request, so it can look at what the request carries.
 */
export const startMcpServer = (serve: (request: IncomingMessage) => McpServer) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{ readonly url: string; readonly close: () => void }>((started) => {
          const http = createServer((request, response) => {
            const server = serve(request);
            const transport = new StreamableHTTPServerTransport({});

            response.on("close", () => {
              void transport.close();
              void server.close();
            });
            void server.connect(transport).then(() => transport.handleRequest(request, response));
          });

          http.listen(0, "127.0.0.1", () => {
            const address = http.address();
            const port = typeof address === "object" && address !== null ? address.port : 0;

            started({ url: `http://127.0.0.1:${port}/mcp`, close: () => http.close() });
          });
        }),
    ),
    ({ close }) => Effect.sync(close),
  );
