import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import { Effect, Layer } from "effect";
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
