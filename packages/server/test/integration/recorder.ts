import { createServer, type IncomingHttpHeaders } from "node:http";
import { buffer } from "node:stream/consumers";

import { Effect } from "effect";

export const startRecorder = (target: string) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{
          readonly url: string;
          readonly headers: ReadonlyArray<IncomingHttpHeaders>;
          readonly server: ReturnType<typeof createServer>;
        }>((listening) => {
          const headers: Array<IncomingHttpHeaders> = [];
          const server = createServer(async (request, response) => {
            headers.push(request.headers);
            const answer = await fetch(`${target}${request.url ?? ""}`, {
              method: request.method ?? "GET",
              headers: { "content-type": "application/json" },
              body: new Uint8Array(await buffer(request)),
            });
            response.writeHead(answer.status, {
              "content-type": answer.headers.get("content-type") ?? "application/json",
            });
            response.end(new Uint8Array(await answer.arrayBuffer()));
          });
          server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            const port = typeof address === "object" && address !== null ? address.port : 0;
            listening({ url: `http://127.0.0.1:${port}`, headers, server });
          });
        }),
    ),
    ({ server }) =>
      Effect.sync(() => {
        server.closeAllConnections();
        server.close();
      }),
  );
