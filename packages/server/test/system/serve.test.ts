import { fileURLToPath } from "node:url";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, FileSystem, Schema } from "effect";
import type { Page } from "playwright-core";

import { afterFirstMessage } from "../integration/after-first-message.ts";
import { calls, setRules, startEmulator } from "../integration/emulator.ts";
import { newPage } from "./browser.ts";
import { longestToPrepare, ownersFolder, run, serve } from "./lumkin.ts";

const Events = Schema.Struct({ events: Schema.Array(Schema.Struct({ type: Schema.String })) });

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

const inView = (page: Page, locator: ReturnType<Page["getByText"]>) =>
  Promise.all([page.getByRole("main").boundingBox(), locator.boundingBox()]).then(
    ([main, box]) =>
      main !== null &&
      box !== null &&
      box.y >= main.y &&
      box.y + box.height <= main.y + main.height,
  );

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
            {
              type: "tool_call",
              name: "workspace__shell",
              arguments: { command: "echo hi > note.txt" },
            },
          ],
        },
        { id: "answer", match: { hasToolResult: true }, reply: [{ type: "text", text: done }] },
      ]);
      const lumkin = serve({ LUMKIN_DATA_DIR: directory });
      const [{ url, stop, canRunCommands }, page] = yield* Effect.all([lumkin, newPage], {
        concurrency: "unbounded",
      });

      const health = yield* Effect.promise(() => fetch(`${url}/health`));
      const events = yield* Effect.promise(() => fetch(`${url}/threads/main/events`));
      const updates = yield* Effect.promise(() => fetch(`${url}/updates`));
      expect([health.status, events.status, updates.status]).toEqual([200, 401, 401]);
      const thread = yield* Effect.promise(() => fetch(`${url}/`, { redirect: "manual" }));
      expect([thread.status, thread.headers.get("location")]).toEqual([302, "/sign-in"]);
      const linked = yield* Effect.promise(() =>
        fetch(`${url}/asks/00000000-0000-4000-8000-000000000001`, { redirect: "manual" }),
      );
      expect([linked.status, linked.headers.get("location")]).toEqual([
        302,
        "/sign-in?next=%2Fasks%2F00000000-0000-4000-8000-000000000001",
      ]);
      const unknown = yield* Effect.promise(() => fetch(`${url}/asks/nothing`));
      expect(unknown.status).toBe(404);
      yield* Effect.promise(async () => {
        const about = await (await fetch(`${url}/about`)).text();
        const [script] = /\/assets\/index-[\w-]+\.js/.exec(about) ?? [];
        const sent = await fetch(url + script, { headers: { "accept-encoding": "br" } });
        expect(sent.headers.get("content-encoding")).toBe("br");
        expect(await sent.text()).toContain("Lumkin");
      });
      yield* Effect.promise(async () => {
        await page.goto(`${url}/about`);
        await page.getByRole("heading", { name: "Lumkin, an assistant of your own" }).waitFor();
        await page.getByRole("link", { name: "Privacy" }).click();
        await page.getByRole("heading", { name: "What it reads from Google" }).waitFor();
        expect(new URL(page.url()).pathname).toBe("/privacy");
      });

      const init = yield* run(["init"], { LUMKIN_DATA_DIR: directory, LUMKIN_URL: url });
      const link = init.stdout.trim();

      expect(yield* clickThrough(page, url, link, "Create a passkey")).toBe("Hi, I'm Lumkin.");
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
      yield* Effect.promise(async () => {
        await page.goto("about:blank");
        await page.goto(link);
        await page.waitForURL(`${url}/`);
        await page.getByRole("heading").waitFor();
      });

      yield* Effect.promise(async () => {
        const signedOut = await page.request.post(`${url}/sign-out`, { headers: { origin: url } });
        expect(signedOut.status()).toBe(204);
        await page.waitForURL(({ pathname }) => pathname === "/sign-in");
      });
      expect((yield* call(page, "GET", "/threads/main/events")).status).toBe(401);
      yield* Effect.promise(async () => {
        await page.goto(`${url}/asks/00000000-0000-4000-8000-000000000001`);
        await page.waitForURL(`${url}/sign-in?next=%2Fasks%2F00000000-0000-4000-8000-000000000001`);
        await page.getByRole("button", { name: "Sign in" }).click();
        await page.waitForURL(`${url}/asks/00000000-0000-4000-8000-000000000001`);
        await page.getByText("This was already answered").waitFor();
      });
      yield* Effect.promise(async () => {
        const kept = await page.request.post(`${url}/files`, {
          headers: { origin: url, "content-type": "text/plain" },
          data: "Pack socks.",
        });
        const { hash } = await kept.json();
        await page.goto("about:blank");
        await page.request.post(`${url}/sign-out`, { headers: { origin: url } });
        await page.goto(`${url}/download/${hash}?name=Trip+%26+list.txt`);
        const downloading = page.waitForEvent("download");
        await page.getByRole("button", { name: "Sign in" }).click();
        const download = await downloading;
        expect(download.suggestedFilename()).toBe("Trip & list.txt");
        await page.getByText("Signed in.").waitFor();

        expect((await page.goto(`${url}/shared/nothing`))?.status()).toBe(404);
        await page.getByRole("heading", { name: "This link has expired." }).waitFor();
      });

      yield* Effect.promise(async () => {
        await page.goto(`${url}/`);
        await page.getByText("Which provider should Lumkin use?").waitFor();
      });
      const connected = yield* call(page, "POST", "/connections/openai", {
        url: `${emulator.url}/v1`,
      });
      expect(connected.status).toBe(204);
      yield* Effect.promise(() =>
        page.getByText("Which provider should Lumkin use?").waitFor({ state: "detached" }),
      );
      yield* Effect.promise(() => page.getByText("What's been on your mind lately?").waitFor());

      yield* canRunCommands;
      yield* Effect.promise(async () => {
        await page.getByRole("textbox", { name: "Write to Lumkin" }).fill("Write a note.");
        await page.getByRole("button", { name: "Send" }).click();
        await page.getByText("Done.", { exact: true }).waitFor();
        expect(await page.getByRole("button", { name: "Ran a command" }).count()).toBe(0);
      });
      const answered = yield* call(page, "GET", "/threads/main/events").pipe(
        Effect.flatMap(({ body }) => Schema.decodeUnknownEffect(Events)(body)),
      );

      expect(afterFirstMessage(answered.events).map(({ type }) => type)).toEqual([
        "input",
        "model-responded",
        "turn-finished",
      ]);
      expect(yield* fs.readFileString(`${ownersFolder(directory)}/workspace/note.txt`)).toBe(
        "hi\n",
      );

      yield* setRules(emulator.url, [
        { id: "thanks", match: {}, reply: [{ type: "text", text: "Any time." }] },
      ]);
      yield* Effect.promise(async () => {
        await page.getByRole("textbox", { name: "Write to Lumkin" }).fill("Thanks.");
        await page.getByRole("button", { name: "Send" }).click();
        const answer = page.getByText("Any time.", { exact: true });
        await answer.waitFor();

        for (let tries = 0; tries < 50 && !(await inView(page, answer)); tries++) {
          await page.waitForTimeout(100);
        }
        expect(await inView(page, answer)).toBe(true);
        expect(await inView(page, page.getByText("Thanks."))).toBe(true);
      });
      yield* setRules(emulator.url, [
        { id: "read", match: {}, reply: [{ type: "text", text: "Read it." }] },
      ]);
      yield* Effect.promise(async () => {
        await page.getByLabel("Attach files").setInputFiles({
          name: "notes.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("Book seats."),
        });
        await page.getByRole("textbox", { name: "Write to Lumkin" }).fill("Here are my notes.");
        await page.getByRole("button", { name: "Send" }).click();
        await page.getByRole("link", { name: "Download notes.txt" }).waitFor();
        await page.getByText("Read it.", { exact: true }).waitFor();
      });
      expect((yield* calls(emulator.url)).at(-1).messages.at(-1)).toMatchObject({
        role: "user",
        parts: [
          {
            type: "text",
            text: expect.stringMatching(/^<message id="\d+" at="[^"]+">\nHere are my notes\.$/),
          },
          {
            type: "text",
            text: 'The file "notes.txt" (text/plain, 11 bytes), at attachments/67f316b9/notes.txt:\nBook seats.\n</message>',
          },
        ],
      });

      yield* setRules(emulator.url, [
        { id: "watch", match: {}, reply: [{ type: "text", text: "Nice view." }] },
      ]);
      const video = yield* fs.readFile(
        fileURLToPath(new URL("../../../web/src/workbench/files/steps", import.meta.url)),
      );
      const shapes = yield* Effect.promise(async () => {
        const shapeOf = () =>
          page.getByRole("group", { name: "steps.mp4" }).evaluate((video) => {
            const style = video.ownerDocument.defaultView?.getComputedStyle(video);

            return [style?.width, style?.height];
          });
        const send = page.getByRole("button", { name: "Send" });
        let show = () => {};
        const shown = new Promise<void>((resolve) => (show = resolve));

        await page.getByLabel("Attach files").setInputFiles({
          name: "steps.mp4",
          mimeType: "video/mp4",
          buffer: Buffer.from(video),
        });
        await send.click({ trial: true });
        await page.route("**/files/*", async (route) => {
          await shown;
          await route.continue();
        });
        await send.click();
        await page.getByText("Nice view.", { exact: true }).waitFor();
        const loading = await shapeOf();
        show();
        await page.locator(".video.appeared").waitFor();

        return [loading, await shapeOf()];
      });
      expect(shapes).toEqual([
        ["180px", "320px"],
        ["180px", "320px"],
      ]);
      expect((yield* stop).code).toBe(0);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  Duration.toMillis(longestToPrepare) + 60_000,
);

it.live("exits with 1 when it can't start", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const settings = { LUMKIN_DATA_DIR: directory, LUMKIN_PORT: "none" };

    expect((yield* run(["serve"], settings)).code).toBe(1);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
