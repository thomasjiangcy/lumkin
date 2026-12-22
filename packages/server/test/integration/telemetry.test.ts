import { createServer } from "node:http";
import { gunzipSync } from "node:zlib";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Ref, Schema } from "effect";
import { OtlpSerialization } from "effect/observability";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpServer,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { SqlClient } from "effect/sql";

import { operatorId } from "#control/members.ts";
import { toListeners } from "#updates.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import { Database } from "#database/database.ts";
import { Owner, ServerDatabase } from "./new-database.ts";
import * as LocalFiles from "#files/local.ts";
import { newPasskeyLink } from "#login/links.ts";
import { newSession } from "#login/sessions.ts";
import * as Telemetry from "#telemetry.ts";
import { ServerForOne } from "./one-person.ts";

const Value = Schema.Struct({
  stringValue: Schema.optionalKey(Schema.String),
  intValue: Schema.optionalKey(Schema.Unknown),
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

const spansIn = (received: ReadonlyArray<Received>) =>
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

const logsIn = (received: ReadonlyArray<Received>) =>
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

const valueOf = (attributes: typeof Attributes.Type, key: string) =>
  attributes.find((attribute) => attribute.key === key)?.value.stringValue;

const collect = Effect.gen(function* () {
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

const sendingTo = (endpoint: string) => configured({ OTEL_EXPORTER_OTLP_ENDPOINT: endpoint });

const AsJson = Telemetry.layerNoDeps.pipe(
  Layer.provide([OtlpSerialization.layerJson, FetchHttpClient.layer]),
);

const Collector = NodeHttpServer.layerServer(createServer, { port: 0, host: "127.0.0.1" });

describe("telemetry", { concurrent: false }, () => {
  it.live("sends one trace for a request before shutdown finishes", () =>
    Effect.gen(function* () {
      const envelopes = yield* collect;

      yield* HttpServer.addressFormattedWith((endpoint) =>
        HttpClient.get("/health").pipe(
          Effect.provide(
            ServerForOne.pipe(
              Layer.provideMerge(NodeHttpServer.layerTest),
              Layer.provide([ServerDatabase, LocalFiles.layer, inProcess, toListeners, toWorkers]),
              Layer.provide(Owner),
              Layer.provide(AsJson),
              Layer.provide(sendingTo(endpoint)),
            ),
          ),
        ),
      );

      const spans = yield* spansIn(yield* Ref.get(envelopes));
      const health = spans.filter(({ name }) => name === "system.health");

      expect(health).toHaveLength(1);

      const related = spans.filter(({ traceId }) => traceId === health[0]?.traceId);
      const attributes = related.flatMap((span) => span.attributes.map(({ key }) => key));

      expect(attributes).toContain("http.response.status_code");
      expect(attributes).toContain("db.query.text");
    }).pipe(Effect.scoped, Effect.provide(Collector)),
  );

  it.live("never sends a setup link's token, a session's, or a sign-in code or state", () =>
    Effect.gen(function* () {
      const envelopes = yield* collect;
      const post = (url: string, body: unknown, cookie = "") =>
        HttpClientRequest.post(url).pipe(
          HttpClientRequest.setHeaders({ origin: "http://localhost", cookie }),
          HttpClientRequest.bodyJsonUnsafe(body),
          HttpClient.execute,
        );

      const code = "ac_never-sent";
      const googleCode = "4/google-code-never-sent";
      const googleState = "google-state-never-sent";
      const tokens = yield* HttpServer.addressFormattedWith((endpoint) =>
        Effect.gen(function* () {
          const link = yield* newPasskeyLink(new URL("http://localhost"));
          const token = new URL(link).hash.slice(1);
          const session = yield* newSession(yield* operatorId);
          const cookie = `__Host-lumkin_session=${session}`;
          const response = {
            id: "a",
            rawId: "a",
            type: "public-key",
            response: { clientDataJSON: "a", attestationObject: "a" },
            clientExtensionResults: {},
          };

          yield* post("/setup/options", { token });
          yield* post("/setup/options", { token: `${token}x` });
          yield* post("/setup", { token, response });
          yield* post("/setup", { token, response: { ...response, response: {} } });
          yield* post(
            "/threads/main/messages",
            { content: [{ type: "text", text: "Hi." }] },
            cookie,
          );
          yield* post(
            "/connections/chatgpt/finish",
            { address: `http://127.0.0.1:1455/auth/callback?code=${code}&state=a` },
            cookie,
          );
          yield* HttpClientRequest.get(
            `/connections/google/finish?code=${encodeURIComponent(googleCode)}&state=${googleState}`,
          ).pipe(HttpClientRequest.setHeaders({ cookie }), HttpClient.execute);
          yield* post("/sign-out", {}, cookie);
          yield* post(
            "/threads/main/messages",
            { content: [{ type: "text", text: "Hi." }] },
            cookie,
          );

          return [token, session, code, googleCode, encodeURIComponent(googleCode), googleState];
        }).pipe(
          Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
          Effect.provide(
            ServerForOne.pipe(
              Layer.provideMerge(NodeHttpServer.layerTest),
              Layer.provideMerge(ServerDatabase),
              Layer.provide([LocalFiles.layer, inProcess, toListeners, toWorkers]),
              Layer.provideMerge(Owner),
              Layer.provide(Telemetry.layer),
              Layer.provide(sendingTo(endpoint)),
            ),
          ),
        ),
      );

      const received = yield* Ref.get(envelopes);
      const spans = received
        .filter(({ path }) => path === "/v1/traces")
        .map(({ body }) => new TextDecoder("latin1").decode(body))
        .join("\n");

      for (const name of [
        "login.registrationOptions",
        "login.register",
        "login.memberWith",
        "login.endSession",
      ]) {
        expect(spans).toContain(name);
      }

      const everything = received
        .map(({ body }) => new TextDecoder("latin1").decode(body))
        .join("\n");

      for (const token of tokens) {
        expect(everything).not.toContain(token);
      }
    }).pipe(Effect.scoped, Effect.provide(Collector)),
  );

  it.live("sends the reason for a failure with its annotations", () =>
    Effect.gen(function* () {
      const envelopes = yield* collect;

      yield* HttpServer.addressFormattedWith((endpoint) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          yield* sql`select * from missing`.pipe(
            Effect.catchCause((cause) => Effect.logError("Query failed", cause)),
            Effect.annotateLogs("attempt", "first"),
            Effect.withSpan("work"),
          );
        }).pipe(
          Effect.provide(
            Database.pipe(
              Layer.provide(Owner),
              Layer.provideMerge(AsJson),
              Layer.provide(sendingTo(endpoint)),
            ),
          ),
        ),
      );

      const received = yield* Ref.get(envelopes);
      const logs = yield* logsIn(received);
      const spans = yield* spansIn(received);
      const failure = logs.find(({ body }) => body?.stringValue === "Query failed");

      expect(valueOf(failure?.attributes ?? [], "attempt")).toBe("first");
      expect(JSON.stringify(failure?.attributes)).toContain("no such table: missing");
      expect(failure?.traceId).toBe(spans.find(({ name }) => name === "work")?.traceId);
    }).pipe(Effect.scoped, Effect.provide(Collector)),
  );
});
