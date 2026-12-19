import { createServer } from "node:http";

import { Effect, Queue } from "effect";
import { TestClock } from "effect/testing";

import { downloadTime } from "#files/sources.ts";

export interface Hosted {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly stalls?: boolean;
}

export const startTelegramApi = (token: string, files: Readonly<Record<string, Hosted>>) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const stalls = Effect.runSync(Queue.unbounded<string>());
      const looked: Array<string> = [];
      const fetched: Array<string> = [];

      const server = createServer((request, response) => {
        let text = "";
        request.setEncoding("utf8");
        request.on("data", (chunk: string) => {
          text += chunk;
        });
        request.on("end", () => {
          const path = decodeURIComponent(new URL(request.url ?? "/", "http://telegram").pathname);

          if (request.method === "POST" && path === `/bot${token}/getFile`) {
            const fileId = String(JSON.parse(text).file_id);
            const file = files[fileId];
            looked.push(fileId);
            response.writeHead(file === undefined ? 400 : 200, {
              "content-type": "application/json",
            });
            response.end(
              JSON.stringify(
                file === undefined
                  ? { ok: false, error_code: 400, description: "Bad Request: invalid file_id" }
                  : {
                      ok: true,
                      result: {
                        file_id: fileId,
                        file_unique_id: `unique-${fileId}`,
                        file_size: file.bytes.length,
                        file_path: file.path,
                      },
                    },
              ),
            );
            return;
          }
          const hosted = Object.values(files).find(
            (file) => path === `/file/bot${token}/${file.path}`,
          );

          if (request.method === "GET" && hosted !== undefined) {
            fetched.push(hosted.path);
            response.writeHead(200, { "content-type": "application/octet-stream" });
            if (hosted.stalls === true) {
              response.write(hosted.bytes);
              Queue.offerUnsafe(stalls, hosted.path);
              return;
            }
            response.end(hosted.bytes);
            return;
          }
          response.writeHead(404, { "content-type": "application/json" });
          response.end(JSON.stringify({ ok: false, error_code: 404, description: "Not Found" }));
        });
      });

      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;

      return {
        url: `http://127.0.0.1:${port}`,
        looked,
        fetched,
        stalls,
        close: () =>
          new Promise<void>((resolve) => {
            server.closeAllConnections();
            server.close(() => resolve());
          }),
      };
    }),
    (api) => Effect.promise(api.close),
  );

export const givingUpOnStalls = <A, E, R>(
  { stalls }: { readonly stalls: Queue.Dequeue<string> },
  effect: Effect.Effect<A, E, R>,
) =>
  Effect.raceFirst(
    effect,
    Queue.take(stalls).pipe(Effect.andThen(TestClock.adjust(downloadTime)), Effect.forever),
  );
