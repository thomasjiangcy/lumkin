import { createServer } from "node:http";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Layer, Option, Predicate, Redacted, Ref, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpServer } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { TestClock } from "effect/testing";

import { connectedResult, disconnectedResult } from "#google/connector.ts";
import { TellGoogleRefused } from "#google/telling.ts";
import { mailbox } from "#google/mailbox.ts";
import { calendarPermissions, emailPermissions, everything, reading } from "#google/permissions.ts";
import { Google, GoogleSignInFailed, GoogleUnreachable } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { forgetConnected, recordConnected } from "#control/connected.ts";
import { Control } from "#control/control.ts";
import { readEvents } from "#thread/events.ts";
import { guessTimeZone } from "#settings.ts";
import { mainThread } from "#thread/threads.ts";
import * as LocalFiles from "#files/local.ts";
import { McpServers } from "#mcp/servers.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { SecretStore } from "#secrets/store.ts";
import { render } from "#prompt/sections.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import { codemode, scriptTools } from "#tools/codemode.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { toListeners } from "#updates.ts";
import { Workers } from "#workers.ts";
import { SignedInAsOwner } from "../browser-headers.ts";
import { AsJson, collect, Collector, everythingIn, sendingTo, spansIn } from "../collector.ts";
import { calls, ConnectedToEmulator, startEmulator } from "../emulator.ts";
import { startMcpServer } from "../mcp-server.ts";
import {
  inNewDataDirectory,
  main,
  ForScripts,
  NewDatabase,
  NewWorkspace,
  ServerDatabase,
  Servers,
} from "../new-database.ts";
import { ServerForOne } from "../one-person.ts";
import { gmailServer } from "./gmail-server.ts";
import { client, consent, googleSetupAt, startGoogleApi } from "./google-api.ts";
import { zoneWhere } from "../home.ts";
import { said } from "../own-messages.ts";
import { soon } from "../waiting.ts";

const inChat = { readOnly: false, changes: "asked-for" } as const;

const returnAddress = "http://localhost/connections/google/finish";

const Kept = Schema.fromJsonString(Schema.Struct({ refresh: Schema.String }));

const KeptBefore = Schema.fromJsonString(
  Schema.Struct({ access: Schema.String, refresh: Schema.String, expiresAt: Schema.Int }),
);

const googleAt = (url: string, mcpUrl: string) =>
  Layer.fresh(Google.layer).pipe(Layer.provideMerge(googleSetupAt(url, mcpUrl)));

const startGoogle = startGoogleApi(returnAddress);

const setUp = Effect.flatMap(GoogleSetup, ({ saveClient }) =>
  saveClient({ clientId: client.clientId, secret: Redacted.make(client.secret) }),
);

const signInAs = (email: string) =>
  Effect.gen(function* () {
    const { signIn, finish } = yield* Google;

    return yield* finish(yield* consent((yield* signIn(returnAddress)).url, email));
  });

const withGoogle = <A, E, R>(test: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { url } = yield* startGoogle;
    const mcp = yield* startMcpServer(gmailServer(url));

    return yield* test.pipe(
      Effect.provide(
        Layer.merge(Servers, ForScripts).pipe(
          Layer.provideMerge(googleAt(url, mcp.url)),
          Layer.provideMerge(NewDatabase),
        ),
      ),
    );
  }).pipe(Effect.scoped);

const context = { threadId: main, callId: "call_0" };

const run = (code: string) =>
  codemode(inChat)
    .run({ code }, context)
    .pipe(
      Effect.map((content) =>
        content.map((part) => (part.type === "text" ? part.text : "")).join(""),
      ),
    );

const subjects = run(
  'return (await email.search({})).threads.map(({ subject }) => subject).join(", ")',
);

it.live("signs in to a Google account, and calls its servers as it", () =>
  withGoogle(
    Effect.gen(function* () {
      const { accounts } = yield* Google;

      expect(yield* Effect.flip(signInAs("ana@example.com"))).toEqual(
        new GoogleSignInFailed({ problem: { why: "no-client" } }),
      );

      yield* setUp;

      expect((yield* signInAs("ana@example.com")).account).toBe("ana@example.com");
      expect(yield* accounts).toEqual(["ana@example.com"]);
      expect(render(yield* scriptTools(inChat))).toContain(
        "ana@example.com (read email, write drafts, archive email and mark it as read).\n// Finds email threads",
      );
      expect(yield* subjects).toBe("[Returned]\nWelcome Ana");
    }),
  ),
);

it.live("turns down what didn't come from a sign-in started here, or came twice", () =>
  withGoogle(
    Effect.gen(function* () {
      const { signIn, finish } = yield* Google;
      yield* setUp;

      const sentBack = yield* consent((yield* signIn(returnAddress)).url, "ana@example.com");
      const forged = new URLSearchParams(sentBack);
      forged.set("state", "forged");

      expect(yield* Effect.flip(finish(forged))).toEqual(
        new GoogleSignInFailed({ problem: { why: "took-too-long" } }),
      );
      expect((yield* finish(sentBack)).account).toBe("ana@example.com");
      expect(yield* Effect.flip(finish(sentBack))).toEqual(
        new GoogleSignInFailed({ problem: { why: "took-too-long" } }),
      );
    }),
  ),
);

it.live("keeps the account out of what it records about Gmail", () =>
  Effect.gen(function* () {
    const received = yield* collect;

    yield* HttpServer.addressFormattedWith((endpoint) =>
      withGoogle(
        Effect.gen(function* () {
          yield* setUp;
          yield* signInAs("ana@example.com");
          yield* subjects;

          const { tools } = yield* McpServers;
          const signedOut = yield* mailbox("cy@example.com");

          expect((yield* Effect.flip(tools(signedOut))).message).toBe(
            "Google no longer lets Lumkin into that account. The owner can sign in again with settings__connect.",
          );
        }),
      ).pipe(Effect.provide(AsJson.pipe(Layer.provide(sendingTo(endpoint))))),
    );

    const all = yield* Ref.get(received);
    const names = (yield* spansIn(all)).map(({ name }) => name);
    const everything = everythingIn(all);

    expect(names).toEqual(expect.arrayContaining(["email.search", "mcp.call"]));
    expect(everything).toContain("no longer lets Lumkin into that account");
    expect(everything).not.toMatch(/(ana|cy)(@|%40)example/);
  }).pipe(Effect.scoped, Effect.provide(Collector)),
);

it.live("refreshes a token about to expire", () =>
  withGoogle(
    Effect.gen(function* () {
      const { token } = yield* Google;
      yield* setUp;
      yield* signInAs("ana@example.com");

      const first = Option.map(yield* token("ana@example.com"), Redacted.value);
      expect(Option.map(yield* token("ana@example.com"), Redacted.value)).toEqual(first);

      yield* TestClock.adjust(Duration.minutes(59));
      const refreshed = Option.map(yield* token("ana@example.com"), Redacted.value);

      expect(Option.isSome(refreshed) && refreshed).not.toEqual(first);
      expect(yield* subjects).toBe("[Returned]\nWelcome Ana");
      expect(yield* token("cy@example.com")).toEqual(Option.none());
    }).pipe(Effect.provide(TestClock.layer())),
  ),
);

it.live("says once that Google stopped letting it in, until they sign in again", () =>
  withGoogle(
    Effect.gen(function* () {
      const google = yield* Google;
      const secrets = yield* SecretStore;
      const { urls } = yield* GoogleSetup;
      const name = "google/account/ana@example.com";
      const kept = Effect.flatMap(secrets.get(name), (value) =>
        Schema.decodeEffect(KeptBefore)(Redacted.value(Option.getOrThrow(value))),
      );

      yield* guessTimeZone(yield* zoneWhere(12));
      yield* setUp;
      yield* signInAs("ana@example.com");
      yield* signInAs("bo@example.com");
      const { refresh, access } = yield* kept;

      yield* Effect.promise(() =>
        fetch(urls.revoke, { method: "POST", body: new URLSearchParams({ token: refresh }) }),
      );
      yield* secrets.set(
        name,
        Redacted.make(yield* Schema.encodeEffect(KeptBefore)({ access, refresh, expiresAt: 0 })),
      );

      expect(yield* google.token("ana@example.com")).toEqual(Option.none());
      expect(yield* google.token("ana@example.com")).toEqual(Option.none());
      expect(yield* google.refused).toMatchObject([{ account: "ana@example.com" }]);
      expect(yield* soon(Effect.filterOrFail(said, (all) => all.length > 0))).toEqual([
        expect.stringMatching(/^Google no longer lets me into ana@example\.com, .*Sign in again/),
      ]);

      yield* Effect.scoped(Layer.build(Layer.fresh(TellGoogleRefused)));
      yield* Effect.sleep("100 millis");
      expect(yield* said).toEqual([]);

      const { url } = yield* google.signIn(returnAddress, { again: "ana@example.com" });
      const asked = new URL(url).searchParams;

      expect(asked.get("login_hint")).toBe("ana@example.com");
      expect(asked.get("scope")?.split(" ").toSorted()).toEqual([...everything].toSorted());
      yield* google.finish(yield* consent(url, "ana@example.com"));
      expect(yield* google.refused).toEqual([]);
      expect(Option.isSome(yield* google.token("ana@example.com"))).toBe(true);
    }).pipe(
      Effect.provide(
        TellGoogleRefused.pipe(
          Layer.provideMerge(Layer.mergeAll(LocalSecrets.layer, inProcess, toListeners)),
        ),
      ),
    ),
  ),
);

it.live("keeps the sign-in when Google only can't answer now", () =>
  Effect.gen(function* () {
    const answers = [429, 503, 401];
    const server = yield* Effect.acquireRelease(
      Effect.promise(
        () =>
          new Promise<ReturnType<typeof createServer>>((resolve) => {
            const made = createServer((_, response) => {
              response
                .writeHead(answers.shift() ?? 500, { "content-type": "application/json" })
                .end(JSON.stringify({ error: "invalid_client" }));
            });
            made.listen(0, "127.0.0.1", () => resolve(made));
          }),
      ),
      (made) => Effect.sync(() => made.close()),
    );
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;

    yield* Effect.gen(function* () {
      const google = yield* Google;
      const secrets = yield* SecretStore;

      yield* setUp;
      yield* secrets.set(
        "google/account/ana@example.com",
        Redacted.make('{"access":"a","refresh":"r","expiresAt":0,"scopes":[]}'),
      );
      while (answers.length > 0) {
        yield* Effect.flip(google.token("ana@example.com"));
      }
      expect(yield* google.refused).toEqual([]);
    }).pipe(
      Effect.provide(
        Layer.merge(googleAt(`http://127.0.0.1:${port}`, ""), LocalSecrets.layer).pipe(
          Layer.provideMerge(NewDatabase),
        ),
      ),
    );
  }).pipe(Effect.scoped),
);

it.live("learns what an account connected before allowed, the first time it's used", () =>
  withGoogle(
    Effect.gen(function* () {
      const google = yield* Google;
      const secrets = yield* SecretStore;
      const name = "google/account/ana@example.com";
      yield* setUp;
      yield* google.finish(
        yield* consent((yield* google.signIn(returnAddress)).url, "ana@example.com", {
          refused: /gmail/,
        }),
      );
      const kept = yield* Schema.decodeEffect(KeptBefore)(
        Redacted.value(Option.getOrThrow(yield* secrets.get(name))),
      );
      yield* secrets.set(name, Redacted.make(yield* Schema.encodeEffect(KeptBefore)(kept)));

      expect(emailPermissions(yield* google.scopes("ana@example.com"))).toHaveLength(3);
      const learned = Option.map(yield* google.token("ana@example.com"), Redacted.value);
      expect(emailPermissions(yield* google.scopes("ana@example.com"))).toEqual([]);
      expect(calendarPermissions(yield* google.scopes("ana@example.com"))).toEqual([
        "read_calendars",
        "change_events",
      ]);
      expect(Option.map(yield* google.token("ana@example.com"), Redacted.value)).toEqual(learned);
    }).pipe(Effect.provide(LocalSecrets.layer)),
  ),
);

const Read = Schema.Struct({
  asks: Schema.Array(
    Schema.Struct({
      toolCallId: Schema.String,
      kind: Schema.String,
      from: Schema.optionalKey(Schema.Unknown),
      id: Schema.String,
      account: Schema.optionalKey(Schema.String),
      permission: Schema.optionalKey(Schema.String),
      problem: Schema.optionalKey(Schema.Unknown),
    }),
  ),
});

const read = HttpClient.get("/threads/main/events").pipe(
  Effect.flatMap((response) => response.json),
  Effect.flatMap(Schema.decodeUnknownEffect(Read)),
);

const status = HttpClient.get("/connections/google").pipe(
  Effect.flatMap((response) => response.json),
);

const log = Effect.flatMap(mainThread(), (id) => readEvents(id));

const finishedTurn = soon(
  log.pipe(Effect.filterOrFail((events) => events.at(-1)?.type === "turn-finished")),
);

const answeredTurn = soon(
  log.pipe(
    Effect.filterOrFail(
      (events) =>
        events.at(-1)?.type === "turn-finished" && events.some(({ type }) => type === "answered"),
    ),
  ),
);

const answerOf = (events: ReadonlyArray<{ type: string; data: unknown }>) =>
  events.find(({ type }) => type === "answered")?.data;

const asked = soon(
  read.pipe(
    Effect.map(({ asks }) => asks[0]),
    Effect.filterOrFail(Predicate.isNotUndefined),
  ),
);

const post = (path: string, body: unknown = {}) =>
  HttpClientRequest.post(path).pipe(HttpClientRequest.bodyJsonUnsafe(body), HttpClient.execute);

const redirected = (path: string) =>
  HttpClient.get(path).pipe(
    Effect.map(({ status, headers }) => ({ status, location: headers.location })),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
  );

const serving = <A, E, R>(
  rules: ReadonlyArray<unknown>,
  test: (url: string) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const googleUrl = (yield* startGoogle).url;
    const mcp = yield* startMcpServer(gmailServer(googleUrl));
    const { url } = yield* startEmulator(rules);

    return yield* test(url).pipe(
      Effect.provide(
        SignedInAsOwner.pipe(
          Layer.provideMerge(
            Layer.merge(ServerForOne, Workers).pipe(
              Layer.provideMerge(NodeHttpServer.layerTest),
              Layer.provideMerge([
                ConnectedToEmulator(url),
                Layer.fresh(Servers).pipe(Layer.provideMerge(googleAt(googleUrl, mcp.url))),
                NewWorkspace,
                inProcess,
                toListeners,
                toWorkers,
              ]),
              Layer.provideMerge(
                inNewDataDirectory(
                  Layer.mergeAll(ServerDatabase, LocalOutputs.layer, LocalFiles.layer),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }).pipe(Effect.scoped);

it.live("asks the owner to connect Google, and goes on once they sign in", () =>
  serving(
    [
      {
        id: "answered",
        match: { textContains: "<answer" },
        reply: [{ type: "text", text: "Ok." }],
      },
      {
        id: "connect",
        match: { hasToolResult: false },
        reply: [
          {
            type: "tool_call",
            name: "settings__connect",
            arguments: { service: "google", message: "Connect google?" },
          },
        ],
      },
      { id: "answer", match: { hasToolResult: true }, reply: [{ type: "text", text: "Done." }] },
    ],
    (url) =>
      Effect.gen(function* () {
        expect(
          (yield* post("/connections/google/client", { clientId: "x", secret: "y" })).status,
        ).toBe(400);
        expect((yield* post("/connections/google/client", client)).status).toBe(204);

        yield* post("/threads/main/messages", { content: [{ type: "text", text: "My mail?" }] });
        const ask = yield* asked;
        const { toolCallId } = ask;
        expect(ask).toEqual({ id: ask.id, toolCallId, kind: "google" });
        expect(yield* status).toEqual({ clientSaved: true, canSetUp: true, accounts: [] });

        const started = yield* redirected("/connections/google/start");
        expect(started.status).toBe(302);

        const sentBack = yield* consent(started.location ?? "", "ana@example.com");
        const finished = yield* HttpClient.get(`/connections/google/finish?${sentBack.toString()}`);

        expect(finished.status).toBe(200);
        expect(yield* finished.text).toBe(
          "Connected ana@example.com. You can close this tab and go back to Lumkin.",
        );

        const again = yield* HttpClient.get(`/connections/google/finish?${sentBack.toString()}`);

        expect(again.status).toBe(400);
        expect(again.headers["content-type"]).toBe("text/plain; charset=utf-8");
        expect(yield* again.text).toBe(
          "Google didn't finish signing in. It isn't from a sign-in started here, or it took too long. Go back to Lumkin and sign in again.",
        );

        expect(answerOf(yield* answeredTurn)).toEqual({
          toolCallId,
          answer: "connected",
          connected: { kind: "google", account: "ana@example.com" },
          result: connectedResult("ana@example.com", everything),
        });
        expect(yield* status).toEqual({
          clientSaved: true,
          canSetUp: true,
          accounts: ["ana@example.com"],
        });
        const connections = yield* Effect.flatMap(
          HttpClient.get("/connections"),
          (response) => response.json,
        );
        expect(connections).toContainEqual({
          kind: "google",
          account: "ana@example.com",
          refused: false,
        });
        expect((yield* read).asks).toEqual([]);
        expect(JSON.stringify((yield* calls(url)).at(-1))).toContain(
          "ana@example.com (read email, write drafts, archive email and mark it as read).",
        );
      }),
  ),
);

const askedOfGoogle = (location: string | undefined) => {
  const params = new URL(location ?? "").searchParams;

  return {
    scope: params.get("scope")?.split(" "),
    hint: params.get("login_hint"),
    keeping: params.get("include_granted_scopes"),
  };
};

it.live("asks for reading first, then for one more thing once a task needs it", () =>
  serving(
    [
      {
        id: "answered",
        match: { textContains: "<answer" },
        reply: [{ type: "text", text: "Ok." }],
      },
      {
        id: "disconnect",
        match: { textContains: "Disconnect Google", hasToolResult: false },
        reply: [
          { type: "tool_call", name: "settings__disconnect", arguments: { service: "google" } },
        ],
      },
      {
        id: "request",
        match: { hasToolResult: false },
        reply: [
          {
            type: "tool_call",
            name: "settings__request_permission",
            arguments: { service: "google", permission: "write_drafts" },
          },
        ],
      },
      { id: "answer", match: { hasToolResult: true }, reply: [{ type: "text", text: "Done." }] },
    ],
    () =>
      Effect.gen(function* () {
        const say = (text: string) =>
          post("/threads/main/messages", { content: [{ type: "text", text }] });
        const permissions = Effect.gen(function* () {
          const google = yield* Google;
          const scopes = yield* google.scopes("ana@example.com");

          return [...emailPermissions(scopes), ...calendarPermissions(scopes)];
        });
        yield* post("/connections/google/client", client);

        const first = yield* redirected("/connections/google/start");
        expect(askedOfGoogle(first.location)).toEqual({
          scope: reading,
          hint: null,
          keeping: "true",
        });
        const connected = yield* consent(first.location ?? "", "ana@example.com", { already: [] });
        yield* HttpClient.get(`/connections/google/finish?${connected.toString()}`);
        expect(yield* permissions).toEqual(["read_email", "read_calendars"]);

        yield* say("Tell the dentist Tuesday works");
        const ask = yield* asked;
        expect(ask).toMatchObject({
          kind: "permission",
          account: "ana@example.com",
          permission: "write_drafts",
        });
        expect(ask.problem).toBeUndefined();

        const start = `/connections/google/start?ask=${ask.id}`;
        const finish = (sentBack: URLSearchParams) =>
          Effect.flatMap(
            HttpClient.get(`/connections/google/finish?${sentBack.toString()}`),
            (response) => response.text,
          );
        const answering = (
          email: string,
          options: { already?: ReadonlyArray<string>; refused?: RegExp },
        ) =>
          Effect.gen(function* () {
            const { location } = yield* redirected(start);
            return yield* finish(yield* consent(location ?? "", email, options));
          });
        const problem = Effect.map(asked, ({ problem }) => problem);
        const { location } = yield* redirected(start);
        expect(askedOfGoogle(location)).toEqual({
          scope: ["openid", "email", "https://www.googleapis.com/auth/gmail.compose"],
          hint: "ana@example.com",
          keeping: "true",
        });

        const state = new URL(location ?? "").searchParams.get("state") ?? "";
        expect(yield* finish(new URLSearchParams({ state, error: "access_denied" }))).toContain(
          "Google says you didn't allow it.",
        );
        expect(yield* problem).toMatchObject({ why: "not-allowed" });

        yield* answering("bo@example.com", { already: reading });
        expect(yield* problem).toMatchObject({ why: "other-account", account: "bo@example.com" });
        expect(yield* status).toMatchObject({ accounts: ["ana@example.com"] });

        yield* answering("ana@example.com", { already: reading, refused: /compose/ });
        expect(yield* problem).toMatchObject({ why: "not-allowed" });

        yield* answering("ana@example.com", { already: [] });
        expect(yield* problem).toMatchObject({ why: "left-out" });
        expect(yield* permissions).toEqual(["read_email", "read_calendars"]);

        yield* finishedTurn;
        yield* say("Try again");
        yield* soon(
          log.pipe(
            Effect.filterOrFail(
              (events) => events.filter(({ type }) => type === "tool-finished").length === 2,
            ),
          ),
        );
        yield* finishedTurn;
        expect((yield* read).asks).toHaveLength(1);

        expect(yield* answering("ana@example.com", { already: reading })).toBe(
          "Allowed. You can close this tab and go back to Lumkin.",
        );
        expect(answerOf(yield* answeredTurn)).toEqual({
          toolCallId: ask.toolCallId,
          answer: "connected",
          connected: {
            kind: "permission",
            service: "google",
            account: "ana@example.com",
            permission: "write_drafts",
          },
          result: "The owner lets you write drafts in ana@example.com now.",
        });
        expect(yield* permissions).toEqual(["read_email", "write_drafts", "read_calendars"]);
        expect((yield* read).asks).toEqual([]);
        expect((yield* redirected(start)).status).toBe(404);
        expect((yield* redirected("/connections/google/start?ask=none")).status).toBe(404);

        yield* say("And another");
        yield* soon(
          log.pipe(
            Effect.filterOrFail((events) =>
              JSON.stringify(events).includes(
                "The owner already lets you write drafts in ana@example.com.",
              ),
            ),
          ),
        );
      }),
  ),
);

it.live("disconnects one Google account once the owner says so", () =>
  serving(
    [
      {
        id: "answered",
        match: { textContains: "<answer" },
        reply: [{ type: "text", text: "Ok." }],
      },
      {
        id: "unsure",
        match: { textContains: "Disconnect Google", hasToolResult: false },
        reply: [
          { type: "tool_call", name: "settings__disconnect", arguments: { service: "google" } },
        ],
      },
      {
        id: "disconnect",
        match: { hasToolResult: false },
        reply: [
          {
            type: "tool_call",
            name: "settings__disconnect",
            arguments: { service: "google", account: "ana@example.com" },
          },
        ],
      },
      { id: "answer", match: { hasToolResult: true }, reply: [{ type: "text", text: "Done." }] },
    ],
    () =>
      Effect.gen(function* () {
        const say = (text: string) =>
          post("/threads/main/messages", { content: [{ type: "text", text }] });
        const results = Effect.map(log, (events) =>
          events.flatMap((event) => (event.type === "tool-finished" ? [event.data] : [])),
        );
        yield* post("/connections/google/client", client);
        yield* signInAs("ana@example.com");
        yield* signInAs("bo@example.com");

        yield* say("Disconnect Google");
        yield* finishedTurn;
        expect((yield* results).at(-1)).toMatchObject({
          content: [{ text: "Say which account: ana@example.com or bo@example.com." }],
          isError: true,
        });

        yield* say("Ana's.");
        const ask = yield* asked;
        expect(ask).toEqual({
          id: ask.id,
          toolCallId: ask.toolCallId,
          kind: "disconnect",
          from: { kind: "google", account: "ana@example.com", usedByOthers: false },
        });
        const accept = `/threads/main/asks/${ask.toolCallId}/disconnect`;

        expect((yield* post(accept)).status).toBe(204);
        expect(answerOf(yield* answeredTurn)).toEqual({
          toolCallId: ask.toolCallId,
          answer: "connected",
          result: disconnectedResult("ana@example.com"),
        });
        expect(yield* status).toEqual({
          clientSaved: true,
          canSetUp: true,
          accounts: ["bo@example.com"],
        });
        expect((yield* post(accept)).status).toBe(404);
        expect((yield* read).asks).toEqual([]);
      }),
  ),
);

it.live(
  "ends access at Google once nobody here uses it, and stays connected when Google can't be reached",
  () =>
    Effect.gen(function* () {
      const emulator = yield* startGoogle;
      const { url } = emulator;

      yield* Effect.gen(function* () {
        const { accounts, disconnect, usedByOthers } = yield* Google;
        const secrets = yield* SecretStore;
        const refresh = Effect.gen(function* () {
          const kept = yield* secrets.get("google/account/ana@example.com");
          const { refresh } = yield* Schema.decodeEffect(Kept)(
            Redacted.value(Option.getOrThrow(kept)),
          );
          return refresh;
        });
        const renewed = (token: string) =>
          Effect.promise(() =>
            fetch(`${url}/oauth2/token`, {
              method: "POST",
              body: new URLSearchParams({
                grant_type: "refresh_token",
                client_id: client.clientId,
                client_secret: client.secret,
                refresh_token: token,
              }),
            }),
          ).pipe(Effect.map((response) => response.ok));
        yield* setUp;
        yield* signInAs("ana@example.com");
        const shared = yield* refresh;

        const ben = "00000000-0000-4000-8000-00000000000b";
        yield* Effect.flatMap(
          Control,
          (control) => control`insert into members (id, created_at) values (${ben}, 0)`,
        );
        yield* recordConnected("google", "ana@example.com", ben);
        expect(yield* usedByOthers("ana@example.com")).toBe(true);
        expect(yield* usedByOthers("bo@example.com")).toBe(false);
        yield* disconnect("ana@example.com");
        expect(yield* accounts).toEqual([]);
        expect(yield* renewed(shared)).toBe(true);

        yield* signInAs("ana@example.com");
        yield* forgetConnected("google", "ana@example.com", ben);
        const token = yield* refresh;

        expect(yield* renewed(token)).toBe(true);
        yield* disconnect("ana@example.com");
        expect(yield* renewed(token)).toBe(false);
        expect(yield* accounts).toEqual([]);

        yield* signInAs("ana@example.com");
        yield* Effect.promise(() => emulator.close());

        expect(yield* Effect.flip(disconnect("ana@example.com"))).toEqual(new GoogleUnreachable());
        expect(yield* accounts).toEqual(["ana@example.com"]);
      }).pipe(
        Effect.provide(
          Layer.merge(googleAt(url, url), LocalSecrets.layer).pipe(Layer.provideMerge(NewDatabase)),
        ),
      );
    }).pipe(Effect.scoped),
);
