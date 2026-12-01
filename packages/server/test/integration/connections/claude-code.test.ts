import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit, FileSystem, Layer } from "effect";
import { HttpClient } from "effect/http";

import { ClaudeCode, ClaudeCodeBundled, layer } from "#connections/claude-code.ts";
import { Files } from "#files/local.ts";
import { Server } from "#server.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toListeners } from "#updates.ts";
import { SignedInAsOwner } from "../browser-headers.ts";
import { inNewDataDirectory, ServerDatabase } from "../new-database.ts";

/** The SDK's Claude Code, with a new home and config folder of its own, never the real ones. */
const InNewHome = (settings: Record<string, string> = {}) =>
  Effect.gen(function* () {
    const home = yield* FileSystem.FileSystem.pipe(
      Effect.flatMap((fs) => fs.makeTempDirectoryScoped()),
    );

    return Layer.fresh(ClaudeCodeBundled).pipe(
      Layer.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            HOME: home,
            PATH: process.env["PATH"],
            CLAUDE_CONFIG_DIR: home,
            ...settings,
          }),
        ),
      ),
    );
  }).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));

const Missing = layer(Effect.succeed("/nowhere/claude"));

const status = Effect.flatMap(ClaudeCode, (claudeCode) => claudeCode.status);

it.live("says Claude Code isn't signed in", () =>
  Effect.gen(function* () {
    expect(yield* status).toEqual({ signedIn: false, plan: null });
  }).pipe(Effect.provide(InNewHome())),
);

it.live("says Claude Code is signed in with a token", () =>
  Effect.gen(function* () {
    expect(yield* status).toEqual({ signedIn: true, plan: null });
  }).pipe(Effect.provide(InNewHome({ CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-test" }))),
);

it.live("keeps an API key from counting as a plan", () =>
  Effect.gen(function* () {
    expect(yield* status).toEqual({ signedIn: false, plan: null });
  }).pipe(Effect.provide(InNewHome({ ANTHROPIC_API_KEY: "sk-ant-api03-test" }))),
);

it.live("fails when Claude Code isn't there", () =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(status);

    expect(Exit.isFailure(exit) && exit.cause.toString()).toContain("ClaudeCodeUnavailable");
  }).pipe(Effect.provide(Missing)),
);

const TestServer = <E>(claudeCode: Layer.Layer<ClaudeCode, E>) =>
  SignedInAsOwner.pipe(
    Layer.provideMerge(
      Server.pipe(
        Layer.provide(claudeCode),
        Layer.provideMerge(NodeHttpServer.layerTest),
        Layer.provideMerge(
          Layer.mergeAll(
            inNewDataDirectory(Layer.merge(ServerDatabase, Files)),
            inProcess,
            toListeners,
            toWorkers,
          ),
        ),
      ),
    ),
  );

it.live("tells the owner whether Claude Code is signed in", () =>
  Effect.gen(function* () {
    const response = yield* HttpClient.get("/connections/claude");

    expect(response.status).toBe(200);
    expect(yield* response.json).toEqual({ signedIn: false, plan: null });
  }).pipe(Effect.provide(TestServer(InNewHome()))),
);

it.live("answers 503 when Claude Code can't be asked", () =>
  Effect.gen(function* () {
    expect((yield* HttpClient.get("/connections/claude")).status).toBe(503);
  }).pipe(Effect.provide(TestServer(Missing))),
);
