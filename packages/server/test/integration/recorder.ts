import { createServer, type IncomingHttpHeaders } from "node:http";
import { buffer } from "node:stream/consumers";

import { Effect } from "effect";

type Recorded = { readonly headers: IncomingHttpHeaders; readonly body: unknown };

export const startRecorder = (target: string, change = (answer: string) => answer) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{
          readonly url: string;
          readonly requests: ReadonlyArray<Recorded>;
          readonly server: ReturnType<typeof createServer>;
        }>((listening) => {
          const requests: Array<Recorded> = [];
          const server = createServer(async (request, response) => {
            const body = await buffer(request);
            const asks = body.length > 0;

            if (asks) {
              requests.push({ headers: request.headers, body: JSON.parse(body.toString()) });
            }
            const answer = await fetch(`${target}${request.url ?? ""}`, {
              method: request.method ?? "GET",
              ...(asks && {
                headers: { "content-type": "application/json" },
                body: new Uint8Array(body),
              }),
            });
            response.writeHead(answer.status, {
              "content-type": answer.headers.get("content-type") ?? "application/json",
            });
            response.end(change(await answer.text()));
          });
          server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            const port = typeof address === "object" && address !== null ? address.port : 0;
            listening({ url: `http://127.0.0.1:${port}`, requests, server });
          });
        }),
    ),
    ({ server }) =>
      Effect.sync(() => {
        server.closeAllConnections();
        server.close();
      }),
  );
