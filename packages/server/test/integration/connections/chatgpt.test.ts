import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Layer, Option, Redacted, Schedule, Schema, Stream } from "effect";
import { LanguageModel } from "effect/ai";
import { HttpClient, HttpClientRequest, HttpIncomingMessage } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { TestClock } from "effect/testing";

import { AnthropicApi } from "#connections/anthropic-api.ts";
import { ChatGpt } from "#connections/chatgpt.ts";
import { ClaudePlan } from "#connections/claude-plan.ts";
import { ClaudeConversations } from "#claude-code/model.ts";
import { Places } from "#files/places.ts";
import { ModelKeys } from "#connections/model-keys.ts";
import { OpenAiApi } from "#connections/openai-api.ts";
import { Database } from "#database/database.ts";
import * as LocalFiles from "#files/local.ts";
import { CurrentThread } from "#model/model.ts";
import { Models } from "#model/models.ts";
import * as LocalSecrets from "#secrets/local.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { Workers } from "#workers.ts";
import { Online } from "#machines/online.ts";
import { readEvents } from "#thread/events.ts";
import { toWorkers } from "#thread/stops.ts";
import { mainThread } from "#thread/threads.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toListeners } from "#updates.ts";
import { NoSnapshots } from "../local-workspaces.ts";
import { SignedInAsOwner } from "../browser-headers.ts";
import { calls, setRules, startEmulator } from "../emulator.ts";
import {
  LocalGoogle,
  BundledClaudeCode,
  ServerCalendars,
  ServerNooks,
  inNewDataDirectory,
  ServerConnectors,
  ServerSearch,
  ServerEmbedding,
  ServerTranscription,
  channelsWith,
  NewWorkspace,
  Servers,
} from "../new-database.ts";
import { startRecorder } from "../recorder.ts";
import { afterFirstMessage } from "../after-first-message.ts";
import { startIssuer } from "./issuer.ts";
import { connectedResult, disconnectedResult } from "#model/connector.ts";
import { connectedProviders } from "#model/providers.ts";
import { switchedResult } from "#thread/answers.ts";
import { ChatGptUrl } from "#model/providers/chatgpt-plan.ts";
import { updateSetting, readSettings } from "#settings.ts";
import { Telegram } from "#telegram/telegram.ts";
import { ServerForOne } from "../one-person.ts";

const Working = Layer.merge(ServerForOne, Workers);

const TestLumkin = (running: typeof Working, issuerUrl: string, modelUrl: string) =>
  SignedInAsOwner.pipe(
    Layer.provideMerge(
      running.pipe(
        Layer.provideMerge(NodeHttpServer.layerTest),
        Layer.provideMerge(
          Layer.mergeAll(
            inNewDataDirectory(
              ServerConnectors.pipe(
                Layer.provideMerge(Models.layer),
                Layer.provide(Layer.succeed(ChatGptUrl, `${modelUrl}/v1`)),
                Layer.provide(ClaudeConversations.layer()),
                Layer.provideMerge(
                  Layer.mergeAll(
                    ChatGpt.layerAt(issuerUrl).pipe(Layer.provide(FetchHttpClient.layer)),
                    OpenAiApi.layerNoDeps,
                    ModelKeys.layerNoDeps,
                    AnthropicApi.layerNoDeps,
                    ClaudePlan.layer,
                    ServerSearch,
                    Online.layerMemory,
                    NoSnapshots,
                    ServerEmbedding,
                    ServerTranscription,
                    Places.layer,
                    channelsWith(Telegram.layer),
                    ServerCalendars,
                    ServerNooks,
                    Servers.pipe(Layer.provideMerge(LocalGoogle)),
                    BundledClaudeCode,
                  ),
                ),
                Layer.provide(LocalSecrets.layer),
                Layer.provideMerge(Layer.mergeAll(Database, LocalOutputs.layer, LocalFiles.layer)),
              ),
            ),
            NewWorkspace,
            inProcess,
            toListeners,
            toWorkers,
          ),
        ),
      ),
    ),
    Layer.provideMerge(TestClock.layer()),
  );

const issuerWith =
  (running: typeof Working) =>
  <A, E, R>(
    test: (issuer: Effect.Success<typeof startIssuer>, modelUrl: string) => Effect.Effect<A, E, R>,
  ) =>
    Effect.gen(function* () {
      const issuer = yield* startIssuer;
      const { url } = yield* startEmulator([
        { id: "reply", reply: [{ type: "text", text: "Hi." }] },
      ]);

      return yield* test(issuer, url).pipe(Effect.provide(TestLumkin(running, issuer.url, url)));
    }).pipe(Effect.scoped);

const withIssuer = issuerWith(Working);

const withIssuerOnly = issuerWith(ServerForOne);

const startSignIn = HttpClient.post("/connections/chatgpt/sign-in").pipe(
  Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Schema.Struct({ url: Schema.String }))),
  Effect.map(({ url }) => url),
);

const finish = (address: string) =>
  HttpClientRequest.post("/connections/chatgpt/finish").pipe(
    HttpClientRequest.bodyJsonUnsafe({ address }),
    HttpClient.execute,
    Effect.map((response) => response.status),
  );

const token = Effect.flatMap(ChatGpt, (chatGpt) => chatGpt.token).pipe(
  Effect.map(Option.map(Redacted.value)),
);

const lapse = (issuerUrl: string) =>
  Effect.promise(() =>
    fetch(`${issuerUrl}/api/accounts/oauth/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: "oaiapp-1",
        refresh_token: "refresh-1",
        resource: "https://api.openai.com/v1",
      }),
    }),
  ).pipe(Effect.andThen(TestClock.adjust("1 hour")));

it.live("signs in with the address pasted back, and keeps who it is for next time", () =>
  withIssuer((issuer) =>
    Effect.gen(function* () {
      expect(yield* token).toEqual(Option.none());

      const first = new URL(yield* startSignIn);
      const asked = Object.fromEntries(first.searchParams);

      expect(`${first.origin}${first.pathname}`).toBe(`${issuer.url}/api/accounts/authorize`);
      expect(asked).toEqual({
        response_type: "code",
        client_id: "dynamic_agent_client",
        redirect_uri: "http://127.0.0.1:1455/auth/callback",
        scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
        resource: "https://api.openai.com/v1",
        state: expect.any(String),
        nonce: expect.any(String),
        code_challenge: expect.any(String),
        code_challenge_method: "S256",
        ext_agent_host_id: expect.stringMatching(/^urn:uuid:[0-9a-f-]{36}$/),
        agent_name_hint: "Lumkin",
      });
      expect(yield* finish(` ${issuer.signIn(first.href)}\n`)).toBe(204);
      expect(yield* token).toEqual(Option.some("access-1"));

      const second = yield* startSignIn;
      const again = new URL(second).searchParams;

      expect(again.get("client_id")).toBe("oaiapp-1");
      expect(again.get("ext_agent_host_id")).toBe(asked.ext_agent_host_id);
      expect(again.has("agent_name_hint")).toBe(false);
      expect(again.get("state")).not.toBe(asked.state);
      expect(yield* finish(issuer.signIn(second))).toBe(204);
      expect(yield* token).toEqual(Option.some("access-2"));
    }),
  ),
);

it.live("signs in with an address copied without its http://, as Safari does", () =>
  withIssuer((issuer) =>
    Effect.gen(function* () {
      const address = issuer.signIn(yield* startSignIn);

      expect(address).toMatch(/^http:\/\/127\.0\.0\.1:1455\//);
      expect(yield* finish(address.replace("http://", ""))).toBe(204);
      expect(yield* token).toEqual(Option.some("access-1"));
    }),
  ),
);

it.live("turns down an address from no sign-in started here, or one used already", () =>
  withIssuer((issuer) =>
    Effect.gen(function* () {
      const address = issuer.signIn(yield* startSignIn);
      const elsewhere = new URL(address);
      elsewhere.searchParams.set("state", "from-elsewhere");

      expect(yield* finish(elsewhere.href)).toBe(400);
      expect(yield* finish("not an address")).toBe(400);
      expect(yield* finish(address)).toBe(204);
      expect(yield* finish(address)).toBe(400);
      expect(issuer.grants).toHaveLength(1);
    }),
  ),
);

it.live("turns down a sign-in that doesn't allow using the plan, or that OpenAI refused", () =>
  withIssuer((issuer) =>
    Effect.gen(function* () {
      const notThePlan = issuer.signIn(yield* startSignIn, { scope: "openid offline_access" });
      const refused = new URL(issuer.signIn(yield* startSignIn));
      refused.searchParams.set("code", "made-up");

      expect(yield* finish(notThePlan)).toBe(400);
      expect(yield* finish(refused.href)).toBe(400);
      expect(yield* token).toEqual(Option.none());
    }),
  ),
);

it.live("refreshes a token about to expire, once for any number of requests", () =>
  withIssuerOnly((issuer) =>
    Effect.gen(function* () {
      yield* finish(issuer.signIn(yield* startSignIn));
      yield* TestClock.adjust("58 minutes");

      expect(yield* token).toEqual(Option.some("access-1"));

      yield* TestClock.adjust("1 minute");

      expect(yield* Effect.all([token, token, token], { concurrency: "unbounded" })).toEqual(
        Array(3).fill(Option.some("access-2")),
      );

      yield* TestClock.adjust("1 hour");

      expect(yield* token).toEqual(Option.some("access-3"));
      expect(issuer.grants.map((grant) => grant.refresh_token)).toEqual([
        undefined,
        "refresh-1",
        "refresh-2",
      ]);
      expect(issuer.grants.map((grant) => grant.client_id)).toEqual(Array(3).fill("oaiapp-1"));
    }),
  ),
);

it.live("stops using a sign-in OpenAI no longer accepts", () =>
  withIssuerOnly((issuer) =>
    Effect.gen(function* () {
      yield* finish(issuer.signIn(yield* startSignIn));
      yield* lapse(issuer.url);

      expect(yield* token).toEqual(Option.none());
      expect(yield* token).toEqual(Option.none());
      expect(issuer.grants).toHaveLength(3);
    }),
  ),
);

const connections = HttpClient.get("/connections").pipe(
  Effect.flatMap((response) => response.json),
);

const send = HttpClientRequest.post("/threads/main/messages").pipe(
  HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text: "Hello." }] }),
  HttpClient.execute,
);

const Thread = Schema.Struct({
  events: Schema.Array(Schema.Struct({ type: Schema.String })),
  waiting: Schema.Array(Schema.Unknown),
});

const thread = HttpClient.get("/threads/main/events").pipe(
  Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Thread)),
  Effect.map(({ events, waiting }) => ({ events: afterFirstMessage(events), waiting })),
);

const finishedTurns = (count: number) =>
  thread.pipe(
    Effect.filterOrFail(
      ({ events }) => events.filter(({ type }) => type === "turn-finished").length === count,
    ),
    Effect.retry(Schedule.spaced(Duration.millis(20))),
    Effect.timeout(Duration.seconds(5)),
    TestClock.withLive,
  );

it.live("has no model until signed in, and answers what was sent meanwhile", () =>
  withIssuer((issuer, modelUrl) =>
    Effect.gen(function* () {
      expect(yield* connections).toEqual([]);

      yield* send;

      expect((yield* thread).waiting).toHaveLength(1);
      expect(yield* finish(issuer.signIn(yield* startSignIn))).toBe(204);
      expect(yield* connections).toEqual([
        { kind: "model", provider: "chatgpt_plan", refused: false },
      ]);

      yield* finishedTurns(1);
      yield* TestClock.adjust("1 hour");
      yield* send;
      yield* finishedTurns(2);

      expect(yield* calls(modelUrl)).toHaveLength(2);
      expect(issuer.grants.map((grant) => grant.grant_type)).toEqual([
        "authorization_code",
        "refresh_token",
      ]);
    }),
  ),
);

it.live("keeps each thread's requests together, so OpenAI reuses what it already read", () =>
  Effect.gen(function* () {
    const issuer = yield* startIssuer;
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const recorder = yield* startRecorder(url);

    yield* Effect.gen(function* () {
      yield* finish(issuer.signIn(yield* startSignIn));
      const { layer } = Option.getOrThrow(yield* Effect.flatMap(Models, ({ current }) => current));
      const askIn = (threadId: string) =>
        Stream.runDrain(LanguageModel.streamText({ prompt: "Hello." })).pipe(
          Effect.provide(layer),
          Effect.provideService(CurrentThread, threadId),
        );

      yield* askIn("one");
      yield* askIn("two");
      yield* askIn("one");
    }).pipe(Effect.provide(TestLumkin(ServerForOne, issuer.url, recorder.url)));

    expect(recorder.requests.map(({ headers }) => headers["session-id"])).toEqual([
      "one",
      "two",
      "one",
    ]);
  }).pipe(Effect.scoped),
);

it.live("keeps the summaries of the plan's model's thinking", () =>
  withIssuer((issuer, modelUrl) =>
    Effect.gen(function* () {
      const thought = "**Greeting back**\n\nThey said hello, so I'll say hi.";
      yield* setRules(modelUrl, [
        {
          id: "reply",
          reply: [
            { type: "reasoning", text: thought },
            { type: "text", text: "Hi." },
          ],
        },
      ]);
      yield* finish(issuer.signIn(yield* startSignIn));
      yield* send;
      yield* finishedTurns(1);
      const events = yield* Effect.flatMap(mainThread(), (id) => readEvents(id));

      expect(events).toContainEqual(
        expect.objectContaining({
          type: "model-responded",
          data: expect.objectContaining({
            content: [
              expect.objectContaining({ type: "thinking", thinking: thought }),
              expect.objectContaining({ type: "text", text: "Hi." }),
            ],
          }),
        }),
      );
    }),
  ),
);

it.live("keeps the model connected first when others are connected, until another is chosen", () =>
  withIssuer((issuer, planUrl) =>
    Effect.gen(function* () {
      const openAi = yield* startEmulator([
        { id: "reply", reply: [{ type: "text", text: "Hi." }] },
      ]);
      const claude = yield* startEmulator([
        { id: "reply", reply: [{ type: "text", text: "Hi." }] },
      ]);
      const connect = (path: string, body: object) =>
        HttpClientRequest.post(path).pipe(
          HttpClientRequest.bodyJsonUnsafe(body),
          HttpClient.execute,
          Effect.map((response) => response.status),
        );
      const kept = Effect.all({
        plan: Effect.map(token, Option.isSome),
        openAi: Effect.flatMap(OpenAiApi, ({ connection }) =>
          Effect.map(connection, Option.isSome),
        ),
        anthropic: Effect.flatMap(AnthropicApi, ({ connection }) =>
          Effect.map(connection, Option.isSome),
        ),
      });
      const asked = Effect.all([calls(planUrl), calls(openAi.url), calls(claude.url)]).pipe(
        Effect.map((each) => each.map((made) => made.length)),
      );

      expect(yield* finish(issuer.signIn(yield* startSignIn))).toBe(204);
      expect(
        yield* connect("/connections/openai", { url: `${openAi.url}/v1`, key: "sk-test" }),
      ).toBe(204);
      expect(yield* kept).toEqual({ plan: true, openAi: true, anthropic: false });
      yield* send;
      yield* finishedTurns(1);

      expect(
        yield* connect("/connections/anthropic", { url: claude.url, key: "sk-ant-test" }),
      ).toBe(204);
      expect(yield* kept).toEqual({ plan: true, openAi: true, anthropic: true });
      yield* send;
      yield* finishedTurns(2);

      expect(yield* finish(issuer.signIn(yield* startSignIn))).toBe(204);
      expect(yield* kept).toEqual({ plan: true, openAi: true, anthropic: true });
      yield* send;
      yield* finishedTurns(3);

      yield* updateSetting("model.provider", "openai_api");
      yield* send;
      yield* finishedTurns(4);

      yield* updateSetting("model.provider", "anthropic_api");
      yield* send;
      yield* finishedTurns(5);

      expect(yield* asked).toEqual([3, 1, 1]);
      expect((yield* calls(openAi.url))[0]).toMatchObject({ model: "gpt-6.2-sol" });
      expect((yield* calls(claude.url))[0]).toMatchObject({ path: "/v1/messages" });
    }),
  ),
);

it.live("stays on a plan whose sign-in lapsed until the owner switches to another model", () =>
  withIssuer((issuer, planUrl) =>
    Effect.gen(function* () {
      const openAi = yield* startEmulator([
        { id: "reply", reply: [{ type: "text", text: "Hi." }] },
      ]);
      const post = (path: string, body: object) =>
        HttpClientRequest.post(path).pipe(
          HttpClientRequest.bodyJsonUnsafe(body),
          HttpClient.execute,
          Effect.map((response) => response.status),
        );
      const api = { kind: "model", provider: "openai_api", refused: false };
      const plan = { kind: "model", provider: "chatgpt_plan" };

      expect(yield* finish(issuer.signIn(yield* startSignIn))).toBe(204);
      yield* post("/connections/openai", { url: `${openAi.url}/v1`, key: "sk-test" });
      yield* lapse(issuer.url);
      yield* setRules(planUrl, [{ id: "signed-out", error: { status: 401, message: "Who?" } }]);

      yield* send;
      yield* finishedTurns(1);
      expect(yield* connections).toEqual([{ ...plan, refused: true }, api]);

      yield* send;
      yield* finishedTurns(2);
      expect(yield* calls(openAi.url)).toEqual([]);

      expect(yield* post("/connections/model", { provider: "anthropic_api" })).toBe(422);
      expect(yield* post("/connections/model", { provider: "openai_api" })).toBe(204);
      expect(yield* connections).toEqual([{ ...plan, refused: false }, api]);

      yield* send;
      yield* finishedTurns(3);
      expect(yield* calls(openAi.url)).toHaveLength(1);
    }),
  ),
);

it.live("moves to the model the owner connects when the one in use was refused", () =>
  withIssuer((issuer, planUrl) =>
    Effect.gen(function* () {
      const openAi = yield* startEmulator([
        { id: "reply", reply: [{ type: "text", text: "Hi." }] },
      ]);

      expect(yield* finish(issuer.signIn(yield* startSignIn))).toBe(204);
      yield* lapse(issuer.url);
      yield* setRules(planUrl, [{ id: "signed-out", error: { status: 401, message: "Who?" } }]);
      yield* send;
      yield* finishedTurns(1);

      yield* HttpClientRequest.post("/connections/openai").pipe(
        HttpClientRequest.bodyJsonUnsafe({ url: `${openAi.url}/v1`, key: "sk-test" }),
        HttpClient.execute,
      );
      expect(yield* readSettings()).toMatchObject({ "model.provider": "openai_api" });

      yield* send;
      yield* finishedTurns(2);
      expect(yield* calls(openAi.url)).toHaveLength(1);
    }),
  ),
);

it.live("asks the owner for another model, and stays on the one in use once it's connected", () =>
  withIssuer((issuer, planUrl) =>
    Effect.gen(function* () {
      const openAi = yield* startEmulator([
        {
          id: "connected",
          match: { textContains: "<answer" },
          reply: [{ type: "text", text: "Thanks." }],
        },
        {
          id: "connect",
          match: { hasToolResult: false },
          reply: [
            {
              type: "tool_call",
              name: "settings__connect",
              arguments: { service: "model", message: "Connect model?" },
            },
          ],
        },
      ]);
      const asks = HttpClient.get("/threads/main/events").pipe(
        Effect.flatMap(
          HttpIncomingMessage.schemaBodyJson(
            Schema.Struct({
              asks: Schema.Array(Schema.Struct({ toolCallId: Schema.String, kind: Schema.String })),
            }),
          ),
        ),
        Effect.map(({ asks }) => asks),
      );

      yield* HttpClientRequest.post("/connections/openai").pipe(
        HttpClientRequest.bodyJsonUnsafe({ url: `${openAi.url}/v1`, key: "sk-test" }),
        HttpClient.execute,
      );
      yield* send;
      const [ask] = yield* asks.pipe(
        Effect.filterOrFail((asks) => asks.length > 0),
        Effect.retry(Schedule.spaced(Duration.millis(20))),
        Effect.timeout(Duration.seconds(5)),
        TestClock.withLive,
      );

      expect(ask).toEqual({ toolCallId: expect.any(String), kind: "model" });

      yield* finishedTurns(1);
      expect(yield* finish(issuer.signIn(yield* startSignIn))).toBe(204);
      yield* finishedTurns(2);

      expect(yield* asks).toEqual([]);
      expect(yield* readSettings()).toMatchObject({ "model.provider": "openai_api" });
      expect(yield* calls(planUrl)).toEqual([]);
      expect(JSON.stringify((yield* calls(openAi.url)).at(-1))).toContain(
        connectedResult("chatgpt_plan", "openai_api"),
      );
    }),
  ),
);

it.live("switches to another connected model once the owner says so, and not before", () =>
  withIssuer((issuer, planUrl) =>
    Effect.gen(function* () {
      const openAi = yield* startEmulator([
        {
          id: "switch",
          match: { hasToolResult: false },
          reply: [
            {
              type: "tool_call",
              name: "settings__update",
              arguments: { key: "model.provider", value: "chatgpt_plan" },
            },
          ],
        },
        { id: "stay", match: { hasToolResult: true }, reply: [{ type: "text", text: "Staying." }] },
      ]);
      const asks = HttpClient.get("/threads/main/events").pipe(
        Effect.flatMap(
          HttpIncomingMessage.schemaBodyJson(
            Schema.Struct({
              asks: Schema.Array(
                Schema.Struct({
                  toolCallId: Schema.String,
                  kind: Schema.String,
                  to: Schema.optionalKey(Schema.Unknown),
                }),
              ),
            }),
          ),
        ),
        Effect.map(({ asks }) => asks),
      );
      const asked = asks.pipe(
        Effect.filterOrFail((asks) => asks.length > 0),
        Effect.retry(Schedule.spaced(Duration.millis(20))),
        Effect.timeout(Duration.seconds(5)),
        TestClock.withLive,
      );
      const answer = (toolCallId: string, how: "switch" | "decline") =>
        HttpClientRequest.post(`/threads/main/asks/${toolCallId}/${how}`).pipe(
          HttpClient.execute,
          Effect.map((response) => response.status),
        );
      const provider = Effect.map(readSettings(), (settings) => settings["model.provider"]);

      yield* HttpClientRequest.post("/connections/openai").pipe(
        HttpClientRequest.bodyJsonUnsafe({ url: `${openAi.url}/v1`, key: "sk-test" }),
        HttpClient.execute,
      );
      expect(yield* finish(issuer.signIn(yield* startSignIn))).toBe(204);
      yield* send;
      const [first] = yield* asked;
      yield* finishedTurns(1);

      expect(first).toEqual({
        toolCallId: expect.any(String),
        kind: "switch-model",
        to: { provider: "chatgpt_plan", name: null },
      });
      expect(yield* provider).toBe("openai_api");

      expect(yield* answer(first?.toolCallId ?? "", "switch")).toBe(204);
      yield* finishedTurns(2);

      expect(yield* provider).toBe("chatgpt_plan");
      expect(JSON.stringify((yield* calls(planUrl))[0])).toContain(
        switchedResult("chatgpt_plan", null),
      );

      yield* updateSetting("model.provider", "openai_api");
      yield* send;
      const [second] = yield* asked;
      yield* finishedTurns(3);
      const called = (yield* calls(openAi.url)).length;

      expect(yield* answer(second?.toolCallId ?? "", "decline")).toBe(204);
      yield* finishedTurns(4);

      expect(yield* provider).toBe("openai_api");
      expect(yield* calls(openAi.url)).toHaveLength(called);
      expect(yield* answer(second?.toolCallId ?? "", "switch")).toBe(404);
    }),
  ),
);

it.live(
  "switches to another of the provider's models once the owner says so, and sets its effort",
  () =>
    withIssuer((issuer) =>
      Effect.gen(function* () {
        const openAi = yield* startEmulator([
          {
            id: "check",
            match: { textContains: "Say ok." },
            reply: [{ type: "text", text: "Ok." }],
          },
          {
            id: "answered",
            match: { textContains: "<answer" },
            reply: [{ type: "text", text: "Done." }],
          },
          {
            id: "rename",
            match: { hasToolResult: false },
            reply: [
              {
                type: "tool_call",
                name: "settings__update",
                arguments: { key: "model.name", value: "gpt-5.4-mini" },
              },
            ],
          },
          { id: "asked", match: { hasToolResult: true }, reply: [{ type: "text", text: "Ok." }] },
        ]);
        const asked = HttpClient.get("/threads/main/events").pipe(
          Effect.flatMap(
            HttpIncomingMessage.schemaBodyJson(
              Schema.Struct({
                asks: Schema.Array(
                  Schema.Struct({ toolCallId: Schema.String, to: Schema.Unknown }),
                ),
              }),
            ),
          ),
          Effect.map(({ asks }) => asks),
          Effect.filterOrFail((asks) => asks.length > 0),
          Effect.retry(Schedule.spaced(Duration.millis(20))),
          Effect.timeout(Duration.seconds(5)),
          TestClock.withLive,
        );
        const settings = Effect.map(readSettings(), (all) => ({
          provider: all["model.provider"],
          name: all["model.name"],
          effort: all["model.reasoning_effort"],
        }));

        yield* HttpClientRequest.post("/connections/openai").pipe(
          HttpClientRequest.bodyJsonUnsafe({ url: `${openAi.url}/v1`, key: "sk-test" }),
          HttpClient.execute,
        );
        yield* send;
        const [ask] = yield* asked;
        yield* finishedTurns(1);

        expect(ask?.to).toEqual({ provider: "openai_api", name: "gpt-5.4-mini" });
        expect((yield* settings).name).toBe("");

        yield* HttpClientRequest.post(`/threads/main/asks/${ask?.toolCallId}/switch`).pipe(
          HttpClient.execute,
        );
        yield* finishedTurns(2);

        const made = yield* calls(openAi.url);
        expect(made.at(-1)).toMatchObject({ model: "gpt-5.4-mini" });
        expect(yield* settings).toEqual({
          provider: "openai_api",
          name: "gpt-5.4-mini",
          effort: "",
        });
        expect(JSON.stringify(made.at(-1))).toContain(switchedResult("openai_api", "gpt-5.4-mini"));

        yield* updateSetting("model.reasoning_effort", "high");
        expect((yield* settings).effort).toBe("high");

        expect(yield* finish(issuer.signIn(yield* startSignIn))).toBe(204);
        expect(yield* settings).toEqual({
          provider: "openai_api",
          name: "gpt-5.4-mini",
          effort: "high",
        });

        yield* updateSetting("model.provider", "chatgpt_plan");
        expect(yield* settings).toEqual({ provider: "chatgpt_plan", name: "", effort: "" });
      }),
    ),
);

it.live("leaves a question about switching models open when the owner connects another", () =>
  withIssuer((issuer, planUrl) =>
    Effect.gen(function* () {
      const openAi = yield* startEmulator([
        { id: "check", match: { textContains: "Say ok." }, reply: [{ type: "text", text: "Ok." }] },
        {
          id: "rename",
          match: { hasToolResult: false },
          reply: [
            {
              type: "tool_call",
              name: "settings__update",
              arguments: { key: "model.name", value: "gpt-5.4-mini" },
            },
          ],
        },
      ]);
      const asks = HttpClient.get("/threads/main/events").pipe(
        Effect.flatMap(
          HttpIncomingMessage.schemaBodyJson(
            Schema.Struct({ asks: Schema.Array(Schema.Struct({ toolCallId: Schema.String })) }),
          ),
        ),
        Effect.map(({ asks }) => asks),
      );

      yield* HttpClientRequest.post("/connections/openai").pipe(
        HttpClientRequest.bodyJsonUnsafe({ url: `${openAi.url}/v1`, key: "sk-test" }),
        HttpClient.execute,
      );
      yield* send;
      yield* asks.pipe(
        Effect.filterOrFail((asks) => asks.length > 0),
        Effect.retry(Schedule.spaced(Duration.millis(20))),
        Effect.timeout(Duration.seconds(5)),
        TestClock.withLive,
      );

      yield* finishedTurns(1);
      const before = yield* asks;

      expect(yield* finish(issuer.signIn(yield* startSignIn))).toBe(204);

      expect(yield* asks).toEqual(before);
      expect(yield* readSettings()).toMatchObject({ "model.provider": "openai_api" });
      expect(yield* calls(planUrl)).toEqual([]);
    }),
  ),
);

it.live("thinks with the next model once one is disconnected, and waits when none is left", () =>
  withIssuer((issuer, planUrl) =>
    Effect.gen(function* () {
      const openAi = yield* startEmulator([
        {
          id: "leave",
          match: { hasToolResult: false },
          reply: [
            {
              type: "tool_call",
              name: "settings__disconnect",
              arguments: { service: "model", account: "openai_api" },
            },
          ],
        },
        { id: "asked", reply: [{ type: "text", text: "Ok." }] },
      ]);
      yield* setRules(planUrl, [
        {
          id: "leave",
          match: { textContains: "And the plan", hasToolResult: false },
          reply: [
            {
              type: "tool_call",
              name: "settings__disconnect",
              arguments: { service: "model", account: "chatgpt_plan" },
            },
          ],
        },
        { id: "done", reply: [{ type: "text", text: "Done." }] },
      ]);
      const asked = HttpClient.get("/threads/main/events").pipe(
        Effect.flatMap(
          HttpIncomingMessage.schemaBodyJson(
            Schema.Struct({
              asks: Schema.Array(
                Schema.Struct({ toolCallId: Schema.String, from: Schema.Unknown }),
              ),
            }),
          ),
        ),
        Effect.map(({ asks }) => asks[0]),
        Effect.filterOrFail((ask) => ask !== undefined),
        Effect.retry(Schedule.spaced(Duration.millis(20))),
        Effect.timeout(Duration.seconds(5)),
        TestClock.withLive,
      );
      const accept = (toolCallId: string) =>
        HttpClientRequest.post(`/threads/main/asks/${toolCallId}/disconnect`).pipe(
          HttpClient.execute,
          Effect.map((response) => response.status),
        );
      const useOpenAi = HttpClientRequest.post("/connections/openai").pipe(
        HttpClientRequest.bodyJsonUnsafe({ url: `${openAi.url}/v1`, key: "sk-test" }),
        HttpClient.execute,
      );

      yield* useOpenAi;
      yield* finish(issuer.signIn(yield* startSignIn));
      yield* send;
      const first = yield* asked;

      expect(first.from).toEqual({
        kind: "model",
        provider: "openai_api",
        inUse: true,
        next: "chatgpt_plan",
      });
      yield* finishedTurns(1);
      expect(yield* accept(first.toolCallId)).toBe(204);
      yield* finishedTurns(2);

      expect((yield* readSettings())["model.provider"]).toBe("chatgpt_plan");
      expect(yield* connectedProviders).toEqual(["chatgpt_plan"]);
      expect(JSON.stringify((yield* calls(planUrl)).at(-1))).toContain(
        disconnectedResult("openai_api"),
      );

      yield* HttpClientRequest.post("/threads/main/messages").pipe(
        HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text: "And the plan" }] }),
        HttpClient.execute,
      );
      const second = yield* asked;
      yield* finishedTurns(3);

      expect(second.from).toEqual({
        kind: "model",
        provider: "chatgpt_plan",
        inUse: true,
        next: null,
      });
      expect(yield* accept(second.toolCallId)).toBe(204);
      expect(yield* connectedProviders).toEqual([]);

      yield* setRules(openAi.url, [{ id: "back", reply: [{ type: "text", text: "I'm back." }] }]);
      yield* useOpenAi;
      yield* finishedTurns(4);

      expect(JSON.stringify((yield* calls(openAi.url)).at(-1))).toContain(
        "The owner disconnected their ChatGPT plan.",
      );
    }),
  ),
);
