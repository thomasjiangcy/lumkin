import { createServer, type IncomingMessage } from "node:http";
import { buffer } from "node:stream/consumers";
import { fileURLToPath } from "node:url";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, FileSystem } from "effect";
import type { Page } from "playwright-core";

import { startEmulator } from "../server/test/integration/emulator.ts";
import type { Home } from "../server/test/integration/home.ts";
import { letterIn } from "../server/test/integration/letter-in.ts";
import { thingsIn } from "../server/test/integration/nooks/publishing-things.ts";
import { connectingIOS, showIOSCode, signedUpPage } from "../server/test/system/browser.ts";
import { freePort, serve } from "../server/test/system/lumkin.ts";
import { CommandFailed, halfTheCores, testSimulator, xcrun } from "./simulator.ts";

const reading = [
  ...connectingIOS.slice(0, 1),
  {
    id: "refused",
    match: { textContains: "Forbidden words." },
    error: {
      status: 400,
      type: "invalid_request_error",
      code: "invalid_prompt",
      message: "Your prompt was flagged.",
    },
  },
  {
    id: "today",
    match: { textContains: "What's on today?" },
    reply: [{ type: "text", text: "Nothing is planned." }],
  },
  {
    id: "tomorrow",
    match: { textContains: "And tomorrow?" },
    reply: [{ type: "text", text: "Dentist at eleven." }],
  },
  {
    id: "slowly",
    match: { textContains: "Take your time.", hasToolResult: false },
    reply: [{ type: "tool_call", name: "workspace__shell", arguments: { command: "sleep 60" } }],
  },
  {
    id: "calendar",
    match: { textContains: "Connect my calendar.", hasToolResult: false },
    reply: [
      {
        type: "tool_call",
        name: "settings__connect",
        arguments: { service: "google", message: "Connect Google?" },
      },
    ],
  },
  {
    id: "signed-out",
    match: { textContains: "Are you signed in?" },
    error: { status: 401, message: "Who?" },
  },
  {
    id: "words",
    match: { textContains: "Send me the words.", hasToolResult: false },
    reply: [
      {
        type: "tool_call",
        name: "thread__send_files",
        arguments: { files: [fileURLToPath(new URL("LumkinTests/page.json", import.meta.url))] },
      },
    ],
  },
  {
    id: "hotel",
    match: { textContains: "Write down the hotel.", hasToolResult: false },
    reply: [
      {
        type: "tool_call",
        name: "workspace__write",
        arguments: { path: "notes/hotel", content: "The Prince" },
      },
    ],
  },
  ...connectingIOS.slice(1),
];

const asThePage = async (page: Page, request: IncomingMessage, path: string) => {
  const body = (await buffer(request)).toString("base64");
  const type = request.headers["content-type"] ?? "application/json";

  return page.evaluate(
    async ([method, path, type, body]) => {
      const response = await fetch(path, {
        method,
        headers: { "content-type": type },
        body: method === "GET" ? null : Uint8Array.from(atob(body), (byte) => byte.charCodeAt(0)),
      });

      return { status: response.status, body: await response.text() };
    },
    [request.method ?? "GET", path, type, body] as const,
  );
};

const cardOn = Effect.fnUntraced(function* (page: Page, home: Home) {
  const port = yield* freePort;

  yield* Effect.acquireRelease(
    Effect.sync(() =>
      createServer((request, response) => {
        const [, path] = /^\/page(\/.+)/.exec(request.url ?? "") ?? [];

        if (path !== undefined) {
          void asThePage(page, request, path).then(
            ({ status, body }) => response.writeHead(status).end(body),
            (error: unknown) => response.writeHead(500).end(String(error)),
          );
          return;
        }
        const [, thread] = /^\/letter\/(.+)/.exec(request.url ?? "") ?? [];

        if (thread !== undefined) {
          void Effect.runPromise(letterIn(thread, home)).then(
            () => response.end(),
            (error: unknown) => response.writeHead(500).end(String(error)),
          );
          return;
        }
        if (request.url !== "/card") {
          response.writeHead(302, { location: "/card" }).end();
          return;
        }
        void showIOSCode(page)
          .then(() => page.locator(".qr").screenshot())
          .then(
            (picture) => response.end(picture),
            (error: unknown) => response.writeHead(500).end(String(error)),
          );
      }).listen(port, "127.0.0.1"),
    ),
    (server) => Effect.sync(() => server.close()),
  );

  return `http://localhost:${port}`;
});

const test = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped();
  const [device, { url }, model] = yield* Effect.all(
    [testSimulator, serve({ LUMKIN_DATA_DIR: directory }), startEmulator(reading)],
    { concurrency: "unbounded" },
  );
  const page = yield* signedUpPage(directory, url, model.url);
  yield* thingsIn({ root: directory, url });
  yield* Effect.promise(() => page.route("**/threads/*/read", (route) => route.abort()));
  const card = yield* cardOn(page, { root: directory, url });
  const output = yield* xcrun(
    [
      "xcodebuild",
      "test",
      "-project",
      "Lumkin.xcodeproj",
      "-scheme",
      "Lumkin",
      "-destination",
      `platform=iOS Simulator,id=${device}`,
      ...halfTheCores,
    ],
    {
      TEST_RUNNER_CARD_URL: `${card}/card`,
      TEST_RUNNER_PAGE_URL: `${card}/page`,
      TEST_RUNNER_REDIRECTING_URL: card,
    },
  );

  const ran = /Test run with [1-9]\d* tests.* passed.*/.exec(output);

  if (ran === null) {
    return yield* new CommandFailed({ message: `${output}\nNo tests ran` });
  }
  const signIns = yield* Effect.promise(() =>
    page.evaluate<string>("fetch('/sign-ins').then((response) => response.text())"),
  );

  if (!signIns.includes('"app":"lumkin","system":"iphone"')) {
    return yield* new CommandFailed({ message: `The app isn't in the list: ${signIns}` });
  }
  yield* Effect.sync(() => process.stdout.write(`${ran[0]}\n`));
}).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

NodeRuntime.runMain(test);
