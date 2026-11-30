import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, FileSystem, Schedule, Schema } from "effect";
import type { Page } from "playwright-core";

import { startEmulator } from "../integration/emulator.ts";
import { newPage } from "./browser.ts";
import { run, serve } from "./lumkin.ts";

const Events = Schema.Struct({ events: Schema.Array(Schema.Struct({ type: Schema.String })) });

/** Calls the API from `page`, as Lumkin's own pages do. */
const call = (page: Page, method: string, path: string, body?: unknown) =>
  Effect.promise(() =>
    page.evaluate(
      async ([method, path, body]) => {
        const response = await fetch(path, {
          method,
          headers: { "content-type": "application/json" },
          body: body === undefined ? null : JSON.stringify(body),
        });
        const json: unknown = response.headers.get("content-type")?.includes("json")
          ? await response.json()
          : null;

        return { status: response.status, body: json };
      },
      [method, path, body] as const,
    ),
  );

/** Opens `url` and clicks `button`, then gives what the page says once it has heard back. */
const click = (page: Page, url: string, button: string) =>
  Effect.promise(async () => {
    // From the setup page itself, a link that differs only after # wouldn't load it again.
    await page.goto("about:blank");
    await page.goto(url);

    const status = page.getByRole("status");
    const before = await status.textContent();

    await page.getByRole("button", { name: button }).click();
    await status.filter({ hasNotText: before ?? "" }).waitFor();
    // While it waits, it may say so with the button disabled. It has heard back once the button
    // is gone, hidden or usable again.
    await page.getByRole("button", { name: button, disabled: true }).waitFor({ state: "hidden" });

    return status.textContent();
  });

/** Opens `url` and clicks `button`, then gives what the conversation, where it lands, greets with. */
const clickThrough = (page: Page, origin: string, url: string, button: string) =>
  Effect.promise(async () => {
    await page.goto("about:blank");
    await page.goto(url);
    await page.getByRole("button", { name: button }).click();
    await page.waitForURL(`${origin}/`);

    return page.getByRole("heading").textContent();
  });

it.live("sets up its owner, who signs in and has a message answered, and exits with 0", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const emulator = yield* startEmulator([
      {
        id: "ask",
        match: { hasToolResult: false },
        reply: [{ type: "tool_call", name: "shell", arguments: { command: "echo hi > note.txt" } }],
      },
      { id: "answer", match: { hasToolResult: true }, reply: [{ type: "text", text: "Done." }] },
    ]);
    const lumkin = serve({
      LUMKIN_DATA_DIR: directory,
      LUMKIN_ENVIRONMENT: "local",
      LUMKIN_MODEL: "openai/gpt-x",
      OPENAI_BASE_URL: `${emulator.url}/v1`,
    });
    // Starting each takes a while, so they start at once.
    const [{ url, stop }, page] = yield* Effect.all([lumkin, newPage], {
      concurrency: "unbounded",
    });

    // Anyone can check its health, but nothing else without signing in.
    const health = yield* Effect.promise(() => fetch(`${url}/health`));
    const events = yield* Effect.promise(() => fetch(`${url}/threads/main/events`));
    const updates = yield* Effect.promise(() => fetch(`${url}/updates`));
    expect([health.status, events.status, updates.status]).toEqual([200, 401, 401]);
    // The conversation sends anyone not signed in to sign in.
    const conversation = yield* Effect.promise(() => fetch(`${url}/`, { redirect: "manual" }));
    expect([conversation.status, conversation.headers.get("location")]).toEqual([302, "/sign-in"]);

    // Setting up signs the owner in, and the link works once.
    const init = yield* run(["init"], { LUMKIN_DATA_DIR: directory, LUMKIN_URL: url });
    const link = init.stdout.trim();

    // It lands on the conversation, which has nothing in it yet.
    expect(yield* clickThrough(page, url, link, "Create a passkey")).toMatch(/^Good \w+\.$/);
    // The page is set in Lumkin's own typefaces, which it serves itself. This runs in the page, so it
    // is a string: these tests have no types for a browser's `document`.
    const typefaces = yield* Effect.promise(() =>
      page.evaluate(
        "document.fonts.ready.then(() => [...document.fonts].map((face) => [face.family, face.status]))",
      ),
    );
    expect(typefaces).toEqual([
      ["Instrument Sans", "loaded"],
      ["Instrument Serif", "loaded"],
    ]);
    expect(yield* Effect.promise(() => page.context().cookies())).toEqual([
      expect.objectContaining({
        name: "__Host-lumkin_session",
        path: "/",
        httpOnly: true,
        secure: true,
        sameSite: "Lax",
      }),
    ]);
    expect(yield* click(page, link, "Create a passkey")).toBe(
      "This link doesn't work. It may have expired or been used. Run lumkin init for a new one.",
    );

    // Signing out and in again.
    expect((yield* call(page, "POST", "/sign-out")).status).toBe(204);
    expect((yield* call(page, "GET", "/threads/main/events")).status).toBe(401);
    expect(yield* clickThrough(page, url, `${url}/sign-in`, "Sign in")).toMatch(/^Good \w+\.$/);

    // The page listens for updates, and is told at once that it is being listened to.
    yield* Effect.promise(() =>
      page.evaluate(`new Promise((resolve) => {
        globalThis.heard = [];
        new EventSource("/updates").onmessage = ({ data }) => {
          globalThis.heard.push(JSON.parse(data));
          resolve();
        };
      })`),
    );

    // A message is answered, using a tool in the workspace.
    yield* call(page, "POST", "/threads/main/messages", {
      content: [{ type: "text", text: "Write a note." }],
    });
    const answered = yield* call(page, "GET", "/threads/main/events").pipe(
      Effect.flatMap(({ body }) => Schema.decodeUnknownEffect(Events)(body)),
      Effect.filterOrFail(({ events }) => events.at(-1)?.type === "turn-finished"),
      Effect.retry(Schedule.spaced(Duration.millis(100))),
      Effect.timeout(Duration.seconds(20)),
    );

    expect(answered.events.map(({ type }) => type)).toEqual([
      "input",
      "model-responded",
      "tool-started",
      "tool-finished",
      "model-responded",
      "turn-finished",
    ]);
    expect(yield* fs.readFileString(`${directory}/workspace/note.txt`)).toBe("hi\n");
    // The page heard that the main thread changed.
    const heard = yield* Effect.promise(() => page.evaluate<Array<unknown>>("globalThis.heard"));
    expect(heard.slice(0, 2)).toEqual([
      { type: "listening" },
      { type: "thread-changed", threadId: 1 },
    ]);
    // It stops without waiting for the page to stop listening.
    expect((yield* stop).code).toBe(0);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("exits with 1 when it can't start", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const settings = { LUMKIN_DATA_DIR: directory, LUMKIN_MODEL: "openai/gpt-x" };

    expect((yield* run(["serve"], { ...settings, LUMKIN_PORT: "none" })).code).toBe(1);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
