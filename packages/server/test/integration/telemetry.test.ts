import { createServer } from "node:http";
import { gunzipSync } from "node:zlib";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Ref, Schema } from "effect";
import {
  HttpClient,
  HttpClientRequest,
  HttpServer,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { SqlClient } from "effect/sql";

import { toListeners } from "#updates.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import { Database } from "#database/database.ts";
import { ServerDatabase } from "./new-database.ts";
import * as LocalFiles from "#files/local.ts";
import { newPasskeyLink } from "#login/links.ts";
import { newSession } from "#login/sessions.ts";
import { Server } from "#server.ts";
import { Telemetry } from "#telemetry.ts";

const ItemHeader = Schema.fromJsonString(
  Schema.Struct({ type: Schema.optionalKey(Schema.String) }),
);

const Attributes = Schema.Record(Schema.String, Schema.Struct({ value: Schema.Unknown }));

const Items = Schema.fromJsonString(
  Schema.Struct({
    items: Schema.Array(
      Schema.Struct({
        trace_id: Schema.String,
        name: Schema.optionalKey(Schema.String),
        body: Schema.optionalKey(Schema.String),
        attributes: Schema.optionalKey(Attributes),
      }),
    ),
  }),
);

// A Sentry envelope is a header line, then a header line and a payload line for each item.
const itemsOfType = (type: string, envelopes: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const found = [];

    for (const envelope of envelopes) {
      const lines = envelope.split("\n").slice(1);

      for (let index = 0; index + 1 < lines.length; index += 2) {
        const header = yield* Schema.decodeUnknownEffect(ItemHeader)(lines[index]);

        if (header.type === type) {
          const payload = yield* Schema.decodeUnknownEffect(Items)(lines[index + 1]);
          found.push(...payload.items);
        }
      }
    }

    return found;
  });

const collect = Effect.gen(function* () {
  const envelopes = yield* Ref.make<ReadonlyArray<string>>([]);

  yield* HttpServer.serveEffect(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const bytes = new Uint8Array(yield* request.arrayBuffer);
      // Sentry compresses larger envelopes.
      const body = new TextDecoder().decode(
        request.headers["content-encoding"] === "gzip" ? gunzipSync(bytes) : bytes,
      );

      yield* Ref.update(envelopes, (previous) => [...previous, body]);

      return HttpServerResponse.empty({ status: 200 });
    }),
  );

  return envelopes;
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

const sendingTo = (endpoint: string) => configured({ SENTRY_SPOTLIGHT: `${endpoint}/stream` });

const Collector = NodeHttpServer.layerServer(createServer, { port: 0, host: "127.0.0.1" });

// Sentry has one client for the whole process, so these tests cannot overlap.
describe("telemetry", { concurrent: false }, () => {
  it.live("sends one trace for a request before shutdown finishes", () =>
    Effect.gen(function* () {
      const envelopes = yield* collect;

      yield* HttpServer.addressFormattedWith((endpoint) =>
        HttpClient.get("/health").pipe(
          Effect.provide(
            Server.pipe(
              Layer.provideMerge(NodeHttpServer.layerTest),
              Layer.provide([ServerDatabase, LocalFiles.layer, inProcess, toListeners, toWorkers]),
              Layer.provide(Telemetry),
              Layer.provide(sendingTo(endpoint)),
            ),
          ),
        ),
      );

      const spans = yield* itemsOfType("span", yield* Ref.get(envelopes));
      const health = spans.filter(({ name }) => name === "system.health");

      expect(health).toHaveLength(1);

      const related = spans.filter(({ trace_id }) => trace_id === health[0]?.trace_id);
      const attributes = related.flatMap((span) => Object.keys(span.attributes ?? {}));

      expect(attributes).toContain("http.response.status_code");
      expect(attributes).toContain("db.query.text");
    }).pipe(Effect.scoped, Effect.provide(Collector)),
  );

  it.live("never sends a setup link's token, a session's or a sign-in code", () =>
    Effect.gen(function* () {
      const envelopes = yield* collect;
      const post = (url: string, body: unknown, cookie = "") =>
        HttpClientRequest.post(url).pipe(
          HttpClientRequest.setHeaders({ origin: "http://localhost", cookie }),
          HttpClientRequest.bodyJsonUnsafe(body),
          HttpClient.execute,
        );

      const code = "ac_never-sent";
      const tokens = yield* HttpServer.addressFormattedWith((endpoint) =>
        Effect.gen(function* () {
          const link = yield* newPasskeyLink(new URL("http://localhost"));
          const token = new URL(link).hash.slice(1);
          const session = yield* newSession();
          const cookie = `__Host-lumkin_session=${session}`;
          const response = {
            id: "a",
            rawId: "a",
            type: "public-key",
            response: { clientDataJSON: "a", attestationObject: "a" },
            clientExtensionResults: {},
          };

          // Each way a request can go: accepted, refused, not verified and not understood.
          yield* post("/setup/options", { token });
          yield* post("/setup/options", { token: `${token}x` });
          yield* post("/setup", { token, response });
          yield* post("/setup", { token, response: { ...response, response: {} } });
          // Signed in, then signed out, and refused after.
          yield* post(
            "/threads/main/messages",
            { content: [{ type: "text", text: "Hi." }] },
            cookie,
          );
          // An address pasted back from signing in to ChatGPT holds a code to sign in with.
          yield* post(
            "/connections/chatgpt/finish",
            { address: `http://127.0.0.1:1455/auth/callback?code=${code}&state=a` },
            cookie,
          );
          yield* post("/sign-out", {}, cookie);
          yield* post(
            "/threads/main/messages",
            { content: [{ type: "text", text: "Hi." }] },
            cookie,
          );

          return [token, session, code];
        }).pipe(
          Effect.provide(
            Server.pipe(
              Layer.provideMerge(NodeHttpServer.layerTest),
              Layer.provideMerge(ServerDatabase),
              Layer.provide([LocalFiles.layer, inProcess, toListeners, toWorkers]),
              Layer.provide(Telemetry),
              Layer.provide(sendingTo(endpoint)),
            ),
          ),
        ),
      );

      const received = yield* Ref.get(envelopes);
      const spans = (yield* itemsOfType("span", received)).map(({ name }) => name);

      expect(spans).toEqual(
        expect.arrayContaining(["login.registrationOptions", "login.register", "login.isSession"]),
      );
      expect(spans).toContain("login.endSession");

      for (const token of tokens) {
        expect(received.join("\n")).not.toContain(token);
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
            Database.pipe(Layer.provideMerge(Telemetry), Layer.provide(sendingTo(endpoint))),
          ),
        ),
      );

      const received = yield* Ref.get(envelopes);
      const logs = yield* itemsOfType("log", received);
      const spans = yield* itemsOfType("span", received);
      const failure = logs.find(({ body }) => body === "Query failed");

      expect(failure?.attributes?.["attempt"]?.value).toBe("first");
      expect(failure?.attributes?.["cause"]?.value).toContain("no such table: missing");
      expect(failure?.trace_id).toBe(spans.find(({ name }) => name === "work")?.trace_id);
    }).pipe(Effect.scoped, Effect.provide(Collector)),
  );
});
