import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit, FileSystem, Layer, Ref, Schedule, Stream } from "effect";
import { HttpServer } from "effect/http";
import { HttpClient } from "effect/http";

import { ClaudeCode, type SignInTerminal } from "#claude-code/program.ts";
import { newSession } from "#login/sessions.ts";
import * as LocalFiles from "#files/local.ts";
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

    return Layer.fresh(ClaudeCode.layer).pipe(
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

const Missing = ClaudeCode.layerFrom(Effect.succeed("/nowhere/claude"));

const status = Effect.flatMap(ClaudeCode, (claudeCode) => claudeCode.status);

it.live("says Claude Code isn't signed in", () =>
  Effect.gen(function* () {
    expect(yield* status).toEqual({ _tag: "Ready", signedIn: false, plan: null });
  }).pipe(Effect.provide(InNewHome())),
);

it.live("says Claude Code is signed in with a token", () =>
  Effect.gen(function* () {
    expect(yield* status).toEqual({ _tag: "Ready", signedIn: true, plan: null });
  }).pipe(Effect.provide(InNewHome({ CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-test" }))),
);

it.live("keeps an API key from counting as a plan", () =>
  Effect.gen(function* () {
    expect(yield* status).toEqual({ _tag: "Ready", signedIn: false, plan: null });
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
            inNewDataDirectory(Layer.merge(ServerDatabase, LocalFiles.layer)),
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
    expect(yield* response.json).toEqual({ _tag: "Ready", signedIn: false, plan: null });
  }).pipe(Effect.provide(TestServer(InNewHome()))),
);

it.live("answers 503 when Claude Code can't be asked", () =>
  Effect.gen(function* () {
    expect((yield* HttpClient.get("/connections/claude")).status).toBe(503);
  }).pipe(Effect.provide(TestServer(Missing))),
);

/** All the terminal has shown so far, kept as it arrives. */
const watch = (terminal: SignInTerminal) =>
  Effect.gen(function* () {
    const shown = yield* Ref.make("");
    yield* terminal.output.pipe(
      Stream.runForEach((text) => Ref.update(shown, (before) => before + text)),
      Effect.forkScoped,
    );
    return shown;
  });

const until = (shown: Ref.Ref<string>, pattern: RegExp) =>
  Ref.get(shown).pipe(
    Effect.filterOrFail((text) => pattern.test(text)),
    Effect.retry(Schedule.spaced("50 millis")),
    Effect.timeout("20 seconds"),
  );

const size = { columns: 100, rows: 24 };

// Claude Code refuses a code without its #, before asking Anthropic, so nothing leaves this machine.
it.live("runs Claude Code's own sign-in in a terminal, passing on what's typed", () =>
  Effect.gen(function* () {
    const terminal = yield* Effect.flatMap(ClaudeCode, (claudeCode) => claudeCode.signIn(size));
    const shown = yield* watch(terminal);

    expect(yield* until(shown, /Paste code here/)).toMatch(/https:\/\/claude\.(ai|com)\//);
    yield* terminal.write("not-a-code\r");
    expect(yield* until(shown, /full code/)).toContain("not-a-code");
  }).pipe(Effect.scoped, Effect.provide(InNewHome())),
);

it.live("stops a sign-in when another starts", () =>
  Effect.gen(function* () {
    const claudeCode = yield* ClaudeCode;
    const first = yield* claudeCode.signIn(size);
    const ended = yield* Ref.make(false);
    yield* first.output.pipe(
      Stream.runDrain,
      Effect.andThen(Ref.set(ended, true)),
      Effect.forkScoped,
    );

    yield* claudeCode.signIn(size);

    yield* Ref.get(ended).pipe(
      Effect.filterOrFail((done) => done),
      Effect.retry(Schedule.spaced("50 millis")),
      Effect.timeout("10 seconds"),
    );
  }).pipe(Effect.scoped, Effect.provide(InNewHome())),
);

/** A program in Claude Code's place that ignores being asked to stop, and says when it's ready. */
const Stubborn = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const program = `${yield* fs.makeTempDirectoryScoped()}/claude`;
  yield* fs.writeFileString(program, `#!/bin/sh\ntrap '' HUP\necho "ready $$"\nexec sleep 30\n`);
  yield* fs.chmod(program, 0o755);

  return ClaudeCode.layerFrom(Effect.succeed(program));
}).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));

it.live("kills a sign-in that ignores being stopped", () =>
  Effect.gen(function* () {
    const pid = yield* Effect.gen(function* () {
      const shown = yield* watch(
        yield* Effect.flatMap(ClaudeCode, (claudeCode) => claudeCode.signIn(size)),
      );
      return Number((yield* until(shown, /ready \d+/)).match(/ready (\d+)/)?.[1]);
    }).pipe(Effect.scoped);

    expect(() => process.kill(pid, 0)).toThrow();
  }).pipe(Effect.provide(Stubborn)),
);

it.live("fails to start a sign-in when Claude Code isn't there", () =>
  Effect.gen(function* () {
    const failed = yield* Effect.flip(
      Effect.flatMap(ClaudeCode, (claudeCode) => claudeCode.signIn(size)),
    );

    expect(failed._tag).toBe("ClaudeCodeUnavailable");
  }).pipe(Effect.scoped, Effect.provide(Missing)),
);

/** A WebSocket to the sign-in, as the owner's page opens it, with what it shows and how it closed. */
const openSignIn = (headers: Record<string, string>) =>
  Effect.gen(function* () {
    const { address } = yield* HttpServer.HttpServer;
    const port = address._tag === "UnixPathAddress" ? 0 : address.port;
    const url = `ws://127.0.0.1:${port}/connections/claude/sign-in?columns=100&rows=24`;
    const shown = yield* Ref.make("");
    const closed = yield* Ref.make<number | "failed" | null>(null);
    // Node's WebSocket takes headers, which a browser sends by itself.
    const socket = yield* Effect.acquireRelease(
      Effect.sync(() => new WebSocket(url, { headers })),
      (socket) => Effect.sync(() => socket.close()),
    );
    socket.addEventListener("message", (event) => {
      Effect.runSync(Ref.update(shown, (before) => before + String(event.data)));
    });
    socket.addEventListener("error", () => Effect.runSync(Ref.set(closed, "failed")));
    socket.addEventListener("close", (event) =>
      Effect.runSync(Ref.update(closed, (before) => before ?? event.code)),
    );
    return { socket, shown, closed };
  });

const asOwner = Effect.map(newSession(), (token) => ({
  origin: "http://localhost",
  cookie: `__Host-lumkin_session=${token}`,
}));

const closedWith = (closed: Ref.Ref<number | "failed" | null>) =>
  Ref.get(closed).pipe(
    Effect.filterOrFail((code) => code !== null),
    Effect.retry(Schedule.spaced("50 millis")),
    Effect.timeout("20 seconds"),
  );

it.live("opens the sign-in to the owner's page, and closes it when Claude Code ends", () =>
  Effect.gen(function* () {
    const { socket, shown, closed } = yield* openSignIn(yield* asOwner);

    expect(yield* until(shown, /Paste code here/)).toMatch(/https:\/\/claude\./);
    socket.send(JSON.stringify({ columns: 60, rows: 20 }));
    socket.send(JSON.stringify({ input: "not-a-code\r" }));
    expect(yield* until(shown, /full code/)).toContain("not-a-code");
    // Ctrl-C ends Claude Code's sign-in, which ends the socket.
    socket.send(JSON.stringify({ input: "\u0003" }));
    expect(yield* closedWith(closed)).toBe(1000);
  }).pipe(Effect.scoped, Effect.provide(TestServer(InNewHome()))),
);

it.live("refuses the sign-in to another site, and to a page that isn't signed in", () =>
  Effect.gen(function* () {
    const session = yield* asOwner;
    const elsewhere = yield* openSignIn({ ...session, origin: "https://elsewhere.example" });
    const signedOut = yield* openSignIn({ origin: "http://localhost" });

    expect(yield* closedWith(elsewhere.closed)).toBe("failed");
    expect(yield* closedWith(signedOut.closed)).toBe("failed");
  }).pipe(Effect.scoped, Effect.provide(TestServer(InNewHome()))),
);

it.live("closes the sign-in with 4000 when Claude Code can't start", () =>
  Effect.gen(function* () {
    const { closed } = yield* openSignIn(yield* asOwner);

    expect(yield* closedWith(closed)).toBe(4000);
  }).pipe(Effect.scoped, Effect.provide(TestServer(Missing))),
);
