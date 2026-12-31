import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { request as ask } from "node:https";
import { createServer as createSocketServer } from "node:net";

import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import { Effect, Layer, Stream, SubscriptionRef } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { Egress } from "#egress/egress.ts";
import { type Handler } from "#egress/rules.ts";

export const serviceAnswering = (
  answer: (request: IncomingMessage, response: ServerResponse) => void,
) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<ReturnType<typeof createServer>>((listening) => {
          const server = createServer(answer);

          server.listen(0, "127.0.0.1", () => listening(server));
        }),
    ),
    (server) =>
      Effect.sync(() => {
        server.closeAllConnections();
        server.close();
      }),
  ).pipe(
    Effect.map((server) => {
      const address = server.address();

      return typeof address === "object" && address !== null ? address.port : 0;
    }),
  );

export const egressTo = (port: number) =>
  Egress.layerOver.pipe(
    Layer.provide(
      Layer.effect(
        HttpClient.HttpClient,
        Effect.map(
          HttpClient.HttpClient,
          HttpClient.mapRequest((request) => {
            const { host, pathname, search } = new URL(request.url);

            return request.pipe(
              HttpClientRequest.setUrl(`http://127.0.0.1:${port}${pathname}${search}`),
              HttpClientRequest.setHeader("x-sent-to", host),
            );
          }),
        ),
      ).pipe(Layer.provide(NodeHttpClient.layerNodeHttp)),
    ),
  );

export const signing: Handler = (request, next) =>
  next(HttpClientRequest.setHeader(request, "authorization", "Bearer real"));

type Asked = {
  readonly to?: string;
  readonly path?: string;
  readonly method?: string;
  readonly headers?: Record<string, string>;
  readonly body?: Uint8Array;
};

type Answer = {
  readonly status: number | undefined;
  readonly headers: Readonly<Record<string, unknown>>;
  readonly text: string;
};

export const openedAt = Effect.fnUntraced(function* (folder: string) {
  const { certificate, open } = yield* Egress;
  const { hosts, take } = yield* open(folder);
  const server = yield* Effect.acquireRelease(
    Effect.sync(() => createSocketServer(take)),
    (server) => Effect.sync(() => server.close()),
  );
  const port = yield* Effect.callback<number>((resume) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      resume(Effect.succeed(typeof address === "object" && address !== null ? address.port : 0));
    });
  });
  const pointed = yield* SubscriptionRef.make<ReadonlyArray<string> | undefined>(undefined);

  yield* Effect.forkScoped(
    Stream.runForEach(hosts, (names) => SubscriptionRef.set(pointed, names)),
  );
  const pointsTo = (...names: ReadonlyArray<string>) =>
    SubscriptionRef.changes(pointed).pipe(
      Stream.filter((now) => now?.join() === names.join()),
      Stream.runHead,
    );

  const send = ({
    to = "api.example.com",
    path = "/",
    method = "GET",
    headers = {},
    body,
  }: Asked = {}) =>
    Effect.callback<Answer, Error>((resume) => {
      ask(
        {
          host: "127.0.0.1",
          port,
          servername: to,
          path,
          method,
          ca: certificate,
          agent: false,
          headers: { host: to, ...headers },
        },
        (response) => {
          const chunks: Array<Buffer> = [];

          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("end", () =>
            resume(
              Effect.succeed({
                status: response.statusCode,
                headers: response.headers,
                text: Buffer.concat(chunks).toString(),
              }),
            ),
          );
        },
      )
        .on("error", (error) => resume(Effect.fail(error)))
        .end(body);
    });

  return { send, pointsTo };
});
