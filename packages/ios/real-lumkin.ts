import { createServer, type IncomingMessage } from "node:http";
import { buffer, text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";

import { Effect, FileSystem } from "effect";
import type { Page } from "playwright-core";

import { runningRelay } from "../relay/test/running-relay.ts";
import { startEmulator } from "../server/test/integration/emulator.ts";
import type { Home } from "../server/test/integration/home.ts";
import { letterIn } from "../server/test/integration/letter-in.ts";
import { thingsIn } from "../server/test/integration/nooks/publishing-things.ts";
import { addingDevice, showDeviceCode, signedUpPage } from "../server/test/system/browser.ts";
import { freePort, serve } from "../server/test/system/lumkin.ts";
import { CommandFailed } from "./simulator.ts";

const reading = [
  ...addingDevice.slice(0, 1),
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
        arguments: { files: [fileURLToPath(new URL("SharedTests/page.json", import.meta.url))] },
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
  ...addingDevice.slice(1),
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

const testRelay = Effect.acquireRelease(
  Effect.promise(() => runningRelay()),
  (relay) => Effect.promise(() => relay.close()),
);
type Relay = Effect.Success<typeof testRelay>;

const proved = async ({ app, certificates }: Relay, request: IncomingMessage) => {
  const { said, genuine } = JSON.parse(await text(request));

  return JSON.stringify(await certificates.prove({ app, signed: said, category: genuine ? 2 : 5 }));
};

const cardOn = Effect.fnUntraced(function* (page: Page, home: Home, relay: Relay) {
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
        if (request.url === "/prove") {
          void proved(relay, request).then(
            (proof) => response.end(proof),
            (error: unknown) => response.writeHead(500).end(String(error)),
          );
          return;
        }
        const [, phone] = /^\/pushed\/(.+)/.exec(request.url ?? "") ?? [];

        if (phone !== undefined) {
          response.end(
            `[${relay.apple
              .to(phone)
              .map(({ body }) => body)
              .join(",")}]`,
          );
          return;
        }
        if (request.url !== "/card") {
          response.writeHead(302, { location: "/card" }).end();
          return;
        }
        void showDeviceCode(page)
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

export const lumkinToTest = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped();
  const relay = yield* testRelay;
  const program = fileURLToPath(new URL("serve-with-relay.ts", import.meta.url));
  const [{ url }, model] = yield* Effect.all(
    [
      serve({ LUMKIN_DATA_DIR: directory }, [process.execPath, program, relay.url]),
      startEmulator(reading),
    ],
    { concurrency: "unbounded" },
  );
  const page = yield* signedUpPage(directory, url, model.url);
  yield* thingsIn({ root: directory, url });
  yield* Effect.promise(() => page.route("**/threads/*/read", (route) => route.abort()));
  const card = yield* cardOn(page, { root: directory, url }, relay);

  return {
    page,
    url,
    settings: {
      TEST_RUNNER_CARD_URL: `${card}/card`,
      TEST_RUNNER_PAGE_URL: `${card}/page`,
      TEST_RUNNER_REDIRECTING_URL: card,
      TEST_RUNNER_RELAY_URL: relay.url,
    },
  };
});

export const passed = Effect.fnUntraced(function* (output: string, page: Page, system: string) {
  const ran = /Test run with [1-9]\d* tests.* passed.*/.exec(output);

  if (ran === null) {
    return yield* new CommandFailed({ message: `${output}\nNo tests ran` });
  }
  const signIns = yield* Effect.promise(() =>
    page.evaluate<string>("fetch('/sign-ins').then((response) => response.text())"),
  );

  if (!signIns.includes(`"app":"lumkin","system":"${system}"`)) {
    return yield* new CommandFailed({ message: `The app isn't in the list: ${signIns}` });
  }
  return ran[0];
});
