import { createServer, type IncomingMessage } from "node:http";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Effect } from "effect";

export const startMcpServer = (
  serve: (request: IncomingMessage) => McpServer,
  status: () => number = () => 200,
) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{ readonly url: string; readonly close: () => void }>((started) => {
          const http = createServer((request, response) => {
            const refused = status();

            if (refused !== 200) {
              response.writeHead(refused, { "content-type": "application/json" });
              response.end(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id: null,
                  error: { code: -32000, message: "No." },
                }),
              );
              return;
            }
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
