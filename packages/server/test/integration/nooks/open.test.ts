import { createSocket } from "node:dgram";
import { createServer } from "node:http";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { Page } from "playwright-core";

import { type Home, second, twoPeople } from "../home.ts";
import { signedInTab, withBrowser } from "./browsing.ts";
import { publishingIn, startThings, withColumn } from "./publishing-things.ts";
import { offer, things } from "./sample-nook.ts";
import { publishNook } from "#nooks/publishing.ts";

const thingsIn = (home: Home) =>
  Effect.gen(function* () {
    const { id, ownerId, first, call } = yield* startThings;
    yield* call("addItem", { title: "Bread" });
    yield* call("addItem", { title: "Milk" });

    return { id, ownerId, first };
  }).pipe(Effect.provide(publishingIn(home.root)), Effect.scoped);

const inside = (tab: Page) => tab.frameLocator("iframe");

const nookFrame = async (tab: Page) => {
  await inside(tab).getByText("Bread").waitFor();
  const [, frame] = tab.frames();
  if (frame === undefined) {
    throw new Error("The nook isn't open.");
  }
  return frame;
};

it.live("opens a nook on its page, at any of its addresses", () =>
  twoPeople(([me], home) =>
    Effect.gen(function* () {
      const { id } = yield* thingsIn(home);
      const browser = yield* withBrowser;
      const tab = yield* signedInTab(browser, home, me.id);
      const at = `${home.url}/nooks/${id}`;

      yield* Effect.promise(async () => {
        await tab.goto(at);
        await inside(tab).getByRole("button", { name: "Milk" }).click();
        await inside(tab).getByRole("heading", { name: "Milk" }).waitFor();
        expect(tab.url()).toBe(`${at}/items/2`);
        expect(await tab.title()).toBe("Things");

        await tab.reload();
        await inside(tab).getByRole("heading", { name: "Milk" }).waitFor();

        await tab.goBack();
        await inside(tab).getByRole("button", { name: "Bread" }).waitFor();
        expect(tab.url()).toBe(at);
      });
    }),
  ),
);

it.live("shows a change made on another device without being asked", () =>
  twoPeople(([me], home) =>
    Effect.gen(function* () {
      const { id } = yield* thingsIn(home);
      const browser = yield* withBrowser;
      const [phone, laptop] = yield* Effect.all([
        signedInTab(browser, home, me.id),
        signedInTab(browser, home, me.id),
      ]);

      yield* Effect.promise(async () => {
        await Promise.all([phone, laptop].map((tab) => tab.goto(`${home.url}/nooks/${id}`)));
        await inside(laptop).getByText("Bread").waitFor();
        await inside(phone).getByRole("button", { name: "Add" }).click();
        await inside(phone).getByRole("textbox", { name: "Name" }).fill("Eggs");
        await inside(phone).getByRole("button", { name: "Save" }).click();
        await inside(phone).getByText("Eggs").waitFor();
        await inside(laptop).getByText("Eggs").waitFor();
      });
    }),
  ),
);

it.live("asks for a refresh when the page is older than the nook", () =>
  twoPeople(([me], home) =>
    Effect.gen(function* () {
      const { id, ownerId, first } = yield* thingsIn(home);
      const browser = yield* withBrowser;
      const tab = yield* signedInTab(browser, home, me.id);

      yield* Effect.promise(async () => {
        await tab.goto(`${home.url}/nooks/${id}`);
        await inside(tab).getByText("Bread").waitFor();
      });
      yield* publishNook(id, ownerId, {
        files: withColumn(things, "colour"),
        basedOn: first,
        summary: "Added a colour",
        offer,
        threadId: null,
      }).pipe(Effect.provide(publishingIn(home.root)), Effect.scoped);
      yield* Effect.promise(async () => {
        await inside(tab).getByRole("button", { name: "Add" }).click();
        await inside(tab).getByRole("textbox", { name: "Name" }).fill("Eggs");
        await inside(tab).getByRole("button", { name: "Save" }).click();
        await inside(tab).getByText("This nook has changed. Refresh to go on.").waitFor();
      });
    }),
  ),
);

it.live("keeps a nook to the people who have it", () =>
  twoPeople((_, home) =>
    Effect.gen(function* () {
      const { id, first } = yield* thingsIn(home);
      const browser = yield* withBrowser;
      const theirs = yield* signedInTab(browser, home, second);
      const page = `${home.url}/api/nooks/${id}/versions/${first}/page`;

      yield* Effect.promise(async () => {
        await theirs.goto(`${home.url}/nooks/${id}`);
        await theirs.getByText("This nook isn't here any more.").waitFor();
        expect((await theirs.goto(page))?.status()).toBe(404);
        await theirs.goto(home.url);
        expect(
          await theirs.evaluate<ReadonlyArray<unknown>>(`(async () => {
            const at = "/api/nooks/${id}";
            const headers = { "content-type": "application/json" };
            const post = (path, body) =>
              fetch(at + path, { method: "POST", headers, body: JSON.stringify(body) });
            const answers = await Promise.all([
              fetch(at),
              post("/calls", { function: "items", input: { done: false }, version: ${first} }),
              post("/page-failures", { message: "x" }),
            ]);
            return [...answers.map(({ status }) => status), await (await fetch("/api/nooks")).json()];
          })()`),
        ).toEqual([404, 404, 404, []]);

        const stranger = await (await browser.newContext()).newPage();
        expect((await stranger.goto(page))?.status()).toBe(401);
        await stranger.goto(`${home.url}/nooks/${id}/items/2`);
        expect(stranger.url()).toBe(
          `${home.url}/sign-in?next=${encodeURIComponent(`/nooks/${id}/items/2`)}`,
        );
      });
    }),
  ),
);

const outside = Effect.acquireRelease(
  Effect.promise(async () => {
    const reached: Array<string> = [];
    const web = createServer((request, response) => {
      reached.push(`${request.method} ${request.url}`);
      response.end();
    });
    const relay = createSocket("udp4").on("message", () => reached.push("udp"));
    await new Promise<void>((resolve) => web.listen(0, "127.0.0.1", resolve));
    await new Promise<void>((resolve) => relay.bind(0, "127.0.0.1", resolve));
    const address = web.address();
    const port = typeof address === "object" ? address?.port : undefined;

    return { reached, web, relay, url: `http://127.0.0.1:${port}`, stun: relay.address().port };
  }),
  ({ web, relay }) =>
    Effect.sync(() => {
      web.close();
      relay.close();
    }),
);

const refusals: Readonly<Record<string, string>> = {
  "reading cookies": "document.cookie",
  "keeping things in the browser": "localStorage.length",
  "keeping a database": "new Promise((_, no) => { indexedDB.open('x').onerror = no })",
  "reading Lumkin's page": "parent.document.body",
  "moving Lumkin's page": "top.location.href = OUT + '/top'",
  "asking Lumkin's server": "fetch('/threads/main/events')",
  "asking another server": "fetch(OUT + '/fetch')",
  "sending on the way out": "if (navigator.sendBeacon(OUT + '/beacon', 'x')) throw 0",
  "running text as code":
    "new Promise((yes, no) => setTimeout(() => { try { yes(eval('1')) } catch (error) { no(error) } }))",
  "adding a link to load": "document.createElement('link')",
  "adding a link by another name":
    "document.createElementNS('http://www.w3.org/1999/xhtml', 'a:LINK')",
  "adding a page as text": "document.body.innerHTML = '<iframe></iframe>'",
  "writing a page": "document.write('<p>')",
  "calling someone": "new RTCPeerConnection()",
};

const leaks: Readonly<Record<string, string>> = {
  picture: "new Image().src = OUT + '/picture'",
  socket: "new WebSocket(OUT.replace('http', 'ws') + '/socket')",
  style:
    "document.head.append(Object.assign(document.createElement('style'), { textContent: `@import '${OUT}/import'; body { background: url(${OUT}/style) }` }))",
  window: "open(OUT + '/window')",
  anchor:
    "document.body.appendChild(Object.assign(document.createElement('a'), { href: OUT + '/anchor', target: '_blank', ping: OUT + '/ping' })).click()",
  form: "document.body.appendChild(Object.assign(document.createElement('form'), { action: OUT + '/form', method: 'post' })).submit()",
  "blank page":
    "{ const frame = document.body.appendChild(document.createElement('iframe')); const peer = new frame.contentWindow.RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:STUN' }] }); peer.createDataChannel('x'); peer.createOffer().then((offer) => peer.setLocalDescription(offer)) }",
  refresh:
    "document.head.append(Object.assign(document.createElement('meta'), { httpEquiv: 'refresh', content: '0;url=' + OUT + '/refresh' }))",
  going: "location.href = OUT + '/going'",
};

it.live("keeps a nook's page from everything but its own functions", () =>
  twoPeople(([me], home) =>
    Effect.gen(function* () {
      const { id } = yield* thingsIn(home);
      const { reached, url, stun } = yield* outside;
      const browser = yield* withBrowser;
      const tab = yield* signedInTab(browser, home, me.id);
      const real = (code: string) =>
        code.replaceAll("OUT", JSON.stringify(url)).replaceAll("STUN", String(stun));

      yield* Effect.promise(async () => {
        await tab.goto(`${home.url}/nooks/${id}`);
        const frame = await nookFrame(tab);
        const allowed: Array<string> = [];

        for (const [name, code] of Object.entries(refusals)) {
          const refused = await frame.evaluate<boolean>(
            `(async () => { try { await (${code.startsWith("if") ? `(() => { ${real(code)} })()` : real(code)}); return false } catch { return true } })()`,
          );
          if (!refused) {
            allowed.push(name);
          }
        }
        expect(allowed).toEqual([]);

        for (const code of Object.values(leaks)) {
          await tab.reload();
          await (await nookFrame(tab)).evaluate(`try { ${real(code)} } catch {}`).catch(() => {});
          await tab.waitForTimeout(100);
        }
        await tab.waitForTimeout(500);
        expect(reached).toEqual([]);
        expect(tab.context().pages()).toHaveLength(1);
        expect(tab.url()).toBe(`${home.url}/nooks/${id}`);

        await tab.goto(url);
        expect(reached).toContain("GET /");
      });
    }),
  ),
);
