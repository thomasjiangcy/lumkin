import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Schema } from "effect";
import type { Page } from "playwright-core";

import { setRules, startEmulator } from "../integration/emulator.ts";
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

const done = ["Done.", ...Array.from({ length: 30 }, (_, n) => `Line ${n + 1} of the note.`)].join(
  "\n\n",
);

/** How far below the top of the conversation `locator` is, in pixels. */
const below = (page: Page, locator: ReturnType<Page["getByText"]>) =>
  Promise.all([page.getByRole("main").boundingBox(), locator.boundingBox()]).then(
    ([main, box]) => (box?.y ?? Infinity) - (main?.y ?? 0),
  );

/** Waits up to 5 s for `locator` to stop moving where `ok` holds, and gives how far below it is. */
const settles = async (
  page: Page,
  locator: ReturnType<Page["getByText"]>,
  ok: (y: number) => boolean,
) => {
  let last = Number.NaN;
  for (let tries = 0; tries < 50; tries++) {
    const y = await below(page, locator);
    if (ok(y) && y === last) {
      return y;
    }
    last = y;
    await page.waitForTimeout(100);
  }
  return last;
};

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

it.live(
  "sets up its owner, who signs in and has a message answered, and exits with 0",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const emulator = yield* startEmulator([
        {
          id: "ask",
          match: { hasToolResult: false },
          reply: [
            { type: "tool_call", name: "shell", arguments: { command: "echo hi > note.txt" } },
          ],
        },
        // Long enough to fill the page, so a message sent after it has somewhere to move to.
        { id: "answer", match: { hasToolResult: true }, reply: [{ type: "text", text: done }] },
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
      expect([conversation.status, conversation.headers.get("location")]).toEqual([
        302,
        "/sign-in",
      ]);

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

      // A message sent from the page is answered there, using a tool in the workspace, as the
      // page hears from /updates that the thread changed.
      yield* Effect.promise(async () => {
        await page.getByRole("textbox", { name: "Write to Lumkin" }).fill("Write a note.");
        await page.getByRole("button", { name: "Send" }).click();
        await page.getByRole("button", { name: "Ran echo hi > note.txt" }).waitFor();
        await page.getByText("Done.", { exact: true }).waitFor();
      });
      const answered = yield* call(page, "GET", "/threads/main/events").pipe(
        Effect.flatMap(({ body }) => Schema.decodeUnknownEffect(Events)(body)),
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

      // A message sent now goes to the top of the conversation, past the long reply above it, and
      // stays there while its answer arrives below it.
      yield* setRules(emulator.url, [
        { id: "thanks", match: {}, reply: [{ type: "text", text: "Any time." }] },
      ]);
      yield* Effect.promise(async () => {
        // Not exact: the time it was sent is in it once the server has it.
        const thanks = page.getByText("Thanks.");

        await page.getByRole("textbox", { name: "Write to Lumkin" }).fill("Thanks.");
        await page.getByRole("button", { name: "Send" }).click();
        // Just below the top, under the message's own margin.
        const placed = await settles(page, thanks, (y) => y >= 0 && y < 64);
        expect(placed).toBeGreaterThanOrEqual(0);
        expect(placed).toBeLessThan(64);
        expect(await below(page, page.getByText("Line 30 of the note."))).toBeLessThan(0);

        await page.getByText("Any time.", { exact: true }).waitFor();
        expect(await below(page, thanks)).toBeCloseTo(placed, 0);
      });
      // It stops without waiting for the page to stop listening.
      expect((yield* stop).code).toBe(0);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  15_000,
);

it.live("exits with 1 when it can't start", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const settings = { LUMKIN_DATA_DIR: directory, LUMKIN_MODEL: "openai/gpt-x" };

    expect((yield* run(["serve"], { ...settings, LUMKIN_PORT: "none" })).code).toBe(1);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
