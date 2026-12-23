import { createServer } from "node:http";
import { gunzipSync } from "node:zlib";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { ConfigProvider, Effect, FileSystem, Layer, Ref, Schema } from "effect";
import { OtlpSerialization } from "effect/observability";
import { FetchHttpClient, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as Telemetry from "#telemetry.ts";

const Value = Schema.Struct({
  stringValue: Schema.optionalKey(Schema.String),
  intValue: Schema.optionalKey(Schema.Union([Schema.String, Schema.Number])),
});

const Attributes = Schema.Array(Schema.Struct({ key: Schema.String, value: Value }));

const Traces = Schema.fromJsonString(
  Schema.Struct({
    resourceSpans: Schema.Array(
      Schema.Struct({
        scopeSpans: Schema.Array(
          Schema.Struct({
            spans: Schema.Array(
              Schema.Struct({
                traceId: Schema.String,
                name: Schema.String,
                attributes: Attributes,
              }),
            ),
          }),
        ),
      }),
    ),
  }),
);

const Logs = Schema.fromJsonString(
  Schema.Struct({
    resourceLogs: Schema.Array(
      Schema.Struct({
        scopeLogs: Schema.Array(
          Schema.Struct({
            logRecords: Schema.Array(
              Schema.Struct({
                traceId: Schema.optionalKey(Schema.String),
                body: Schema.optionalKey(Value),
                attributes: Attributes,
              }),
            ),
          }),
        ),
      }),
    ),
  }),
);

type Received = { readonly path: string; readonly body: Uint8Array };

const text = (body: Uint8Array) => new TextDecoder().decode(body);

export const spansIn = (received: ReadonlyArray<Received>) =>
  Effect.forEach(
    received.filter(({ path }) => path === "/v1/traces"),
    ({ body }) => Schema.decodeUnknownEffect(Traces)(text(body)),
  ).pipe(
    Effect.map((batches) =>
      batches.flatMap(({ resourceSpans }) =>
        resourceSpans.flatMap(({ scopeSpans }) => scopeSpans.flatMap(({ spans }) => spans)),
      ),
    ),
  );

export const logsIn = (received: ReadonlyArray<Received>) =>
  Effect.forEach(
    received.filter(({ path }) => path === "/v1/logs"),
    ({ body }) => Schema.decodeUnknownEffect(Logs)(text(body)),
  ).pipe(
    Effect.map((batches) =>
      batches.flatMap(({ resourceLogs }) =>
        resourceLogs.flatMap(({ scopeLogs }) => scopeLogs.flatMap(({ logRecords }) => logRecords)),
      ),
    ),
  );

export const valueOf = (attributes: typeof Attributes.Type, key: string) => {
  const value = attributes.find((attribute) => attribute.key === key)?.value;

  return value?.stringValue ?? value?.intValue?.toString();
};

export const collect = Effect.gen(function* () {
  const received = yield* Ref.make<ReadonlyArray<Received>>([]);

  yield* HttpServer.serveEffect(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const bytes = new Uint8Array(yield* request.arrayBuffer);
      const body = request.headers["content-encoding"] === "gzip" ? gunzipSync(bytes) : bytes;

      yield* Ref.update(received, (previous) => [
        ...previous,
        { path: new URL(request.url, "http://collector").pathname, body },
      ]);

      return HttpServerResponse.empty({ status: 200 });
    }),
  );

  return received;
});

const configured = (settings: Record<string, string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    return ConfigProvider.layer(
      ConfigProvider.fromUnknown({
        LUMKIN_DATA_DIR: directory,
        LUMKIN_URL: "http://localhost",
        ...settings,
      }),
    );
  }).pipe(Layer.unwrap, Layer.provide(NodeFileSystem.layer));

export const sendingTo = (endpoint: string) =>
  configured({ OTEL_EXPORTER_OTLP_ENDPOINT: endpoint });

export const AsJson = Telemetry.layerNoDeps.pipe(
  Layer.provide([OtlpSerialization.layerJson, FetchHttpClient.layer]),
);

export const Collector = NodeHttpServer.layerServer(createServer, { port: 0, host: "127.0.0.1" });

export const everythingIn = (received: ReadonlyArray<Received>) =>
  received.map(({ body }) => new TextDecoder("latin1").decode(body)).join("\n");
