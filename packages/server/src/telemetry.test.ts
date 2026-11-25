import { createServer } from "node:http";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Ref, Schema } from "effect";
import { HttpClient, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http";

import { Database } from "./database.ts";
import { Server } from "./server.ts";
import { Telemetry } from "./telemetry.ts";

const Traces = Schema.Struct({
  resourceSpans: Schema.Array(
    Schema.Struct({
      scopeSpans: Schema.Array(
        Schema.Struct({
          spans: Schema.Array(
            Schema.Struct({
              name: Schema.String,
              traceId: Schema.String,
              attributes: Schema.Array(Schema.Struct({ key: Schema.String })),
            }),
          ),
        }),
      ),
    }),
  ),
});

interface Export {
  readonly url: string;
  readonly authorization: string | undefined;
  readonly body: string;
}

const collect = Effect.gen(function* () {
  const exports = yield* Ref.make<ReadonlyArray<Export>>([]);

  yield* HttpServer.serveEffect(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const body = yield* request.text;
      const received = { url: request.url, authorization: request.headers.authorization, body };

      yield* Ref.update(exports, (previous) => [...previous, received]);

      return HttpServerResponse.empty({ status: 200 });
    }),
  );

  return exports;
});

const runServer = (settings: Record<string, string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    yield* HttpClient.get("/health").pipe(
      Effect.provide(
        Server.pipe(
          Layer.provideMerge(NodeHttpServer.layerTest),
          Layer.provide(Database),
          Layer.provide(Telemetry),
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: directory, ...settings }),
            ),
          ),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer));

const Collector = NodeHttpServer.layerServer(createServer, { port: 0, host: "127.0.0.1" });

it.live("exports connected telemetry before shutdown finishes", () =>
  Effect.gen(function* () {
    const exports = yield* collect;

    yield* HttpServer.addressFormattedWith((endpoint) =>
      runServer({
        OTEL_EXPORTER_OTLP_ENDPOINT: endpoint,
        OTEL_EXPORTER_OTLP_HEADERS: "authorization=Bearer%20example",
      }),
    );

    const received = yield* Ref.get(exports);

    expect(new Set(received.map(({ url }) => url))).toEqual(
      new Set(["/v1/logs", "/v1/metrics", "/v1/traces"]),
    );
    expect(received.every(({ authorization }) => authorization === "Bearer example")).toBe(true);

    const traces = yield* Effect.forEach(
      received.filter(({ url }) => url === "/v1/traces"),
      ({ body }) => Schema.decodeUnknownEffect(Schema.fromJsonString(Traces))(body),
    );
    const spans = traces
      .flatMap(({ resourceSpans }) => resourceSpans)
      .flatMap(({ scopeSpans }) => scopeSpans)
      .flatMap(({ spans }) => spans);
    const health = spans.filter(({ name }) => name === "system.health");

    expect(health).toHaveLength(1);

    const related = spans.filter(({ traceId }) => traceId === health[0]?.traceId);
    const attributes = related.flatMap(({ attributes }) => attributes.map(({ key }) => key));

    expect(attributes).toContain("http.response.status_code");
    expect(attributes).toContain("db.query.text");
  }).pipe(Effect.scoped, Effect.provide(Collector)),
);
