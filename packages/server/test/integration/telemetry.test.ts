import { createHash } from "node:crypto";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Ref, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse, HttpServer } from "effect/http";
import { SqlClient } from "effect/sql";

import { operatorId } from "#control/members.ts";
import { shareFile } from "#control/shared-files.ts";
import { toListeners } from "#updates.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import { Database } from "#database/database.ts";
import { Owner, ServerDatabase } from "./new-database.ts";
import * as LocalFiles from "#files/local.ts";
import { newPasskeyLink } from "#login/links.ts";
import { newPasskey } from "./login/passkey.ts";
import { newSession } from "#login/sessions.ts";
import * as Telemetry from "#telemetry.ts";
import {
  AsJson,
  collect,
  Collector,
  everythingIn,
  logsIn,
  sendingTo,
  spansIn,
  valueOf,
} from "./collector.ts";
import { ServerForOne } from "./one-person.ts";

const Challenge = Schema.Struct({ challenge: Schema.String });
const Approved = Schema.Struct({ code: Schema.String });
const Connected = Schema.Struct({ session: Schema.String });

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

  it.live(
    "never sends a setup link's token, a shared file's, a session's, or a sign-in code or state",
    () =>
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
        const passkey = newPasskey();
        const appVerifier = "app-verifier-never-sent".padEnd(43, "-");
        const appState = "app-state-never-sent";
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
            yield* HttpClient.get(`/connect-app?challenge=a&state=${appState}`);

            const asked = (path: string, body: unknown) =>
              post(path, body).pipe(
                Effect.flatMap(HttpClientResponse.schemaBodyJson(Challenge)),
                Effect.map(({ challenge }) => challenge),
              );
            const own = new URL(yield* newPasskeyLink(new URL("http://localhost"))).hash.slice(1);
            yield* post("/setup", {
              token: own,
              response: passkey.register(yield* asked("/setup/options", { token: own })),
            });
            const { code: appCode } = yield* post("/sign-in/app/approve", {
              response: passkey.signIn(yield* asked("/sign-in/options", {})),
              challenge: createHash("sha256").update(appVerifier).digest("base64url"),
            }).pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(Approved)));
            const { session: appSession } = yield* post("/sign-in/app", {
              code: appCode,
              verifier: appVerifier,
            }).pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(Connected)));
            yield* post("/sign-out", {}, cookie);
            yield* post(
              "/threads/main/messages",
              { content: [{ type: "text", text: "Hi." }] },
              cookie,
            );

            const shared = yield* shareFile(yield* operatorId, { hash: "0".repeat(64) });
            const { status } = yield* HttpClient.get(`/shared/${shared}`);

            expect(status).toBe(404);

            return [
              token,
              shared,
              session,
              code,
              googleCode,
              encodeURIComponent(googleCode),
              googleState,
              appCode,
              appVerifier,
              appSession,
              appState,
            ];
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

        const everything = everythingIn(received);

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
