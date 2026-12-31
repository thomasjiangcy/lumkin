import { createSocket } from "node:dgram";
import { createServer } from "node:http";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { Page } from "playwright-core";

import { second, twoPeople } from "../home.ts";
import { inWholeBrowser, signedInTab, withBrowser } from "./browsing.ts";
import { publishingIn, startThingsCalled, thingsIn, withColumn } from "./publishing-things.ts";
import { offer, things } from "./sample-nook.ts";
import { operatorId } from "#control/members.ts";
import { addNook } from "#nooks/nooks.ts";
import { publishNook } from "#nooks/publishing.ts";

const plants = Effect.gen(function* () {
  yield* addNook({
    ownerId: yield* operatorId,
    name: "Plants",
    identifier: "plants",
    about: "When they were watered",
    scene: "watering",
  });
});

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
        const back = tab.getByRole("button", { name: "Back" });
        expect(await back.count()).toBe(0);

        await inside(tab).getByRole("button", { name: "Milk" }).click();
        await back.click();
        await inside(tab).getByRole("button", { name: "Bread" }).waitFor();
        await tab.goForward();
        await inside(tab).getByRole("heading", { name: "Milk" }).waitFor();

        const straight = await tab.context().newPage();
        await straight.goto(`${at}/items/2`);
        await straight.getByRole("button", { name: "Back" }).click();
        await inside(straight).getByRole("button", { name: "Bread" }).waitFor();
        expect(straight.url()).toBe(at);
        await straight.getByRole("link", { name: "Back to Lumkin" }).waitFor();
      });
    }),
  ),
);

it.live("shows its picture until it has something to show, but not for ever", ({ expect }) =>
  twoPeople(([me], home) =>
    Effect.gen(function* () {
      const { id } = yield* thingsIn(home);
      const browser = yield* withBrowser;
      const tab = yield* signedInTab(browser, home, me.id);
      const picture = tab.getByRole("img", { name: "Loading" });

      yield* Effect.promise(async () => {
        const held: Array<() => Promise<void>> = [];
        await tab.route("**/calls", (route) => {
          held.push(() => route.continue());
        });

        await tab.goto(`${home.url}/nooks/${id}`);
        await expect.poll(() => held.length).toBeGreaterThan(0);
        await picture.waitFor();
        await Promise.all(held.splice(0).map((answer) => answer()));
        await inside(tab).getByText("Bread").waitFor();
        await picture.waitFor({ state: "detached" });

        await tab.reload();
        await expect.poll(() => held.length).toBeGreaterThan(0);
        await picture.waitFor();
        await picture.waitFor({ state: "detached" });
        expect(await inside(tab).getByText("Bread").count()).toBe(0);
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

it.live("asks for a refresh when the page is older than the nook", ({ expect }) =>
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
        await tab.getByRole("button", { name: "Refresh" }).click();
        await inside(tab).getByText("Bread").waitFor();
        expect(await tab.locator("iframe").getAttribute("src")).toContain(
          `/versions/${first + 1}/`,
        );
        await expect.poll(() => tab.evaluate("history.state")).toBe(null);
        await tab.goBack();
        expect(tab.url()).toBe("about:blank");
      });
    }),
  ),
);

it.live("lists nooks to the people who have them", () =>
  twoPeople(([me], home) =>
    Effect.gen(function* () {
      const { id, first } = yield* thingsIn(home);
      yield* plants.pipe(Effect.provide(publishingIn(home.root)), Effect.scoped);
      const browser = yield* withBrowser;
      const [mine, theirs] = yield* Effect.all([
        signedInTab(browser, home, me.id),
        signedInTab(browser, home, second),
      ]);
      const link = (tab: Page) => tab.getByRole("link", { name: "Nooks" });

      yield* Effect.promise(async () => {
        const listening: Array<string> = [];
        mine.on("request", (request) => {
          if (request.resourceType() === "eventsource" || request.url().endsWith("/updates")) {
            listening.push(request.url());
          }
        });
        await mine.setViewportSize({ width: 320, height: 640 });
        await mine.goto(home.url);
        const [button, avatar, first] = await Promise.all([
          link(mine).boundingBox(),
          mine.getByRole("img", { name: "Lumkin" }).boundingBox(),
          mine.locator(".column > :first-child").boundingBox(),
        ]);
        const middleOf = (box: typeof button) => (box?.y ?? 0) + (box?.height ?? 0) / 2;
        expect(middleOf(avatar)).toBe(middleOf(button));
        expect((avatar?.x ?? 0) + (avatar?.width ?? 320)).toBeLessThan(button?.x ?? 0);
        expect((avatar?.y ?? 640) + (avatar?.height ?? 0)).toBeLessThanOrEqual(first?.y ?? 0);
        expect(listening).toHaveLength(1);
        await link(mine).click();
        await mine.getByRole("link", { name: "Things" }).click();
        await inside(mine).getByText("Bread").waitFor();
        expect(mine.url()).toBe(`${home.url}/nooks/${id}`);
        await mine.goto(`${home.url}/nooks`);
        await mine.getByRole("link", { name: "Things" }).waitFor();
        expect(await mine.getByRole("listitem").count()).toBe(1);

        await theirs.goto(home.url);
        await theirs.getByRole("textbox").waitFor();
        expect(await link(theirs).count()).toBe(0);
        await theirs.goto(`${home.url}/nooks`);
        await theirs.getByText("No nooks yet.").waitFor();
        expect(await theirs.getByRole("link", { name: "Things" }).count()).toBe(0);

        const stranger = await (await browser.newContext()).newPage();
        await stranger.goto(`${home.url}/nooks`);
        expect(stranger.url()).toBe(`${home.url}/sign-in?next=%2Fnooks`);
      });

      yield* startThingsCalled("Records", "records").pipe(
        Effect.provide(publishingIn(home.root)),
        Effect.scoped,
      );
      yield* Effect.promise(async () => {
        await mine.evaluate(`fetch("/api/nooks/${id}/calls", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ function: "addItem", input: { title: "Jam" }, version: ${first} }),
        })`);
        await mine.getByRole("link", { name: "Records" }).waitFor();
      });
    }),
  ),
);

it.live("keeps a nook to the people who have it", () =>
  twoPeople(([me], home) =>
    Effect.gen(function* () {
      const { id, first } = yield* thingsIn(home);
      const browser = yield* withBrowser;
      const [mine, theirs] = yield* Effect.all([
        signedInTab(browser, home, me.id),
        signedInTab(browser, home, second),
      ]);
      const page = `${home.url}/api/nooks/${id}/versions/${first}/page`;

      yield* Effect.promise(async () => {
        const opened = await mine.goto(page);
        expect([opened?.status(), opened?.headers()["content-encoding"]]).toEqual([200, "br"]);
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
  "opening another kind of connection": "new WebTransport('https://example.com')",
  "loading a style sheet that loads things": "new XSLTProcessor()",
  "putting links back": "Object.defineProperty(Document.prototype, 'createElement', { value: 1 })",
  "making a link of its own": "class extends HTMLLinkElement {}",
  "taking a link from another document":
    "document.implementation.createDocument('http://www.w3.org/1999/xhtml', 'link')",
  "adding a link as text": "document.body.setHTML('<link>', { sanitizer: { elements: ['link'] } })",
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

it.live("sends the headers that seal a nook's page, and only lets that page hold one", () =>
  twoPeople(([me], home) =>
    Effect.gen(function* () {
      const { id, first } = yield* thingsIn(home);
      const browser = yield* withBrowser;
      const tab = yield* signedInTab(browser, home, me.id);
      const policyOf = async (path: string) =>
        (await tab.goto(`${home.url}${path}`))?.headers()["content-security-policy"]?.split("; ");

      yield* Effect.promise(async () => {
        const answer = await tab.goto(`${home.url}/api/nooks/${id}/versions/${first}/page`);

        expect(answer?.headers()).toMatchObject({
          "content-security-policy": [
            "sandbox allow-scripts allow-forms",
            "default-src 'none'",
            "script-src 'unsafe-inline'",
            "style-src 'unsafe-inline'",
            "img-src data: blob:",
            "font-src data:",
            "form-action 'none'",
            "base-uri 'none'",
            "frame-ancestors 'self'",
            "require-trusted-types-for 'script'",
            "trusted-types 'none'",
          ].join("; "),
          "connection-allowlist": "()",
          "referrer-policy": "no-referrer",
        });
        expect(await policyOf(`/nooks/${id}`)).toContain("frame-src 'self'");
        expect((await policyOf("/"))?.filter((rule) => rule.startsWith("frame-"))).toEqual([
          "frame-ancestors 'none'",
        ]);
        await tab.goto(`${home.url}/nooks/${id}`);
        expect(await tab.locator("iframe").getAttribute("sandbox")).toBe(
          "allow-scripts allow-forms",
        );
      });
    }),
  ),
);

it.live("listens only to the nook, and only so much", () =>
  twoPeople(([me], home) =>
    Effect.gen(function* () {
      const { id } = yield* thingsIn(home);
      const browser = yield* withBrowser;
      const tab = yield* signedInTab(browser, home, me.id);
      const at = `${home.url}/nooks/${id}`;
      let told = 0;

      yield* Effect.promise(async () => {
        tab.on("request", (request) => {
          told += request.url().endsWith("/page-failures") ? 1 : 0;
        });
        await tab.goto(at);
        const frame = await nookFrame(tab);

        await tab.evaluate("postMessage({ type: 'go', path: '/elsewhere' })");
        await frame.evaluate(
          "for (let n = 0; n < 9; n++) parent.postMessage({ type: 'broke', message: 'x' }, '*')",
        );
        await tab.evaluate("history.pushState = () => { throw new Error('Too often') }");
        await inside(tab).getByRole("button", { name: "Milk" }).click();
        await inside(tab).getByRole("heading", { name: "Milk" }).waitFor();
        expect(tab.url()).toBe(at);
        expect(told).toBe(5);
      });
    }),
  ),
);

it.live("asks them to sign in again, or to update a browser that can't seal a nook", () =>
  twoPeople(([me], home) =>
    Effect.gen(function* () {
      const { id } = yield* thingsIn(home);
      const browser = yield* withBrowser;
      const tab = yield* signedInTab(browser, home, me.id);
      const old = yield* signedInTab(browser, home, me.id);
      const at = `/nooks/${id}`;

      yield* Effect.promise(async () => {
        await old.addInitScript("delete window.trustedTypes");
        await old.goto(home.url + at);
        await old.getByText("Update your browser to open nooks.").waitFor();
        expect(await old.locator("iframe").count()).toBe(0);

        await tab.goto(home.url + at);
        await inside(tab).getByText("Bread").waitFor();
        await tab.context().clearCookies();
        await inside(tab).getByRole("button", { name: "Milk" }).click();
        await tab.waitForURL(`${home.url}/sign-in?next=**`);
        expect(new URL(tab.url()).searchParams.get("next")).toBe(`${at}/items/2`);
      });
    }),
  ),
);

const lookups: ReadonlyArray<string> = [
  "location.href = OUT",
  "document.body.appendChild(Object.assign(document.createElement('a'), { href: OUT })).click()",
  "document.body.appendChild(Object.assign(document.createElement('form'), { action: OUT })).submit()",
  "document.head.append(Object.assign(document.createElement('meta'), { httpEquiv: 'refresh', content: '0;url=' + OUT }))",
  "document.body.appendChild(Object.assign(document.createElement('iframe'), { src: OUT }))",
  "document.body.appendChild(Object.assign(document.createElement('iframe'), { src: OUT, sandbox: '', hidden: true }))",
];

it.live("never even looks up an address for a nook", () =>
  twoPeople(([me], home) =>
    Effect.gen(function* () {
      const { id } = yield* thingsIn(home);
      const { url } = yield* outside;
      const looked = yield* inWholeBrowser(home, me.id, async (tab) => {
        for (const [index, code] of lookups.entries()) {
          await tab.goto(`${home.url}/nooks/${id}`);
          await (
            await nookFrame(tab)
          )
            .evaluate(code.replaceAll("OUT", JSON.stringify(`https://nook-${index}.lumkin.test/`)))
            .catch(() => {});
          await tab.waitForTimeout(150);
        }
        await tab.goto(url);
        await tab.evaluate("location.href = 'https://plain.lumkin.test/'").catch(() => {});
        await tab.waitForTimeout(300);
      });

      expect(looked).toContain("plain.lumkin.test");
      expect(looked.match(/nook-\d\.lumkin\.test/g)).toBeNull();
    }),
  ),
);
