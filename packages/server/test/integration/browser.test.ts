import { createSocket } from "node:dgram";
import { createServer } from "node:http";

import { expect, it } from "@effect/vitest";
import { Effect, Layer, Logger, Stream } from "effect";

import { Chrome } from "#browser/chrome.ts";
import { SiteLimits } from "#browser/limits.ts";
import { localBrowserReaching } from "#browser/local.ts";
import { toListeners } from "#updates.ts";
import { BrowserPages } from "#browser/pages.ts";
import { BrowserProviders } from "#browser/providers.ts";
import * as LocalFiles from "#files/local.ts";
import { FileStore } from "#files/store.ts";
import { actOnPage, openPage } from "#tools/browser.ts";
import type { ToolResult } from "#tools/tool.ts";
import { inNewDataDirectory, main, owner, ServerDatabase, side } from "./new-database.ts";

type Pages = Readonly<Record<string, string | ((others: Sites) => string | undefined)>>;
type Sites = { readonly secret: string; readonly udp: number };

const html = (body: string, title = "Tables") =>
  `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;

const site = (pages: Pages, others: Sites) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const asked: Array<string> = [];
      const server = createServer((request, response) => {
        const { pathname } = new URL(request.url ?? "/", "http://here");
        const page = pages[pathname];

        asked.push(request.url ?? "");
        const answer =
          page === undefined ? html("Not here") : typeof page === "function" ? page(others) : page;

        if (answer !== undefined) {
          response
            .writeHead(page === undefined ? 404 : 200, { "content-type": "text/html" })
            .end(answer);
        }
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;

      return { server, asked, host: `127.0.0.1:${port}`, base: `http://127.0.0.1:${port}` };
    }),
    ({ server }) =>
      Effect.sync(() => {
        server.closeAllConnections();
        server.close();
      }),
  );

const listener = Effect.acquireRelease(
  Effect.promise(async () => {
    const heard: Array<number> = [];
    const socket = createSocket("udp4", (message) => heard.push(message.length));

    await new Promise<void>((resolve) => socket.bind(0, "127.0.0.1", resolve));

    return { socket, heard, port: socket.address().port };
  }),
  ({ socket }) => Effect.sync(() => socket.close()),
);

const context = { threadId: main, callId: "call_0" };

const wordsOf = (result: ToolResult) =>
  ("content" in result ? result.content : result)
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("");

type Steps = Parameters<typeof actOnPage.run>[0]["steps"];

const open = (url: string, threadId = main) =>
  Effect.map(openPage.run({ url }, { ...context, threadId }), wordsOf);
const act = (page: string, ...steps: Steps) =>
  Effect.map(actOnPage.run({ page, steps }, context), wordsOf);

const idOf = (page: string) =>
  /^Page (p\w+) on /m.exec(page)?.[1] ?? expect.fail(`No page's id in:\n${page}`);
const withoutId = (page: string) => page.replaceAll(/\bp[0-9a-f]{8}\b/g, "p1");

const notOpen =
  "That page isn't open any more. Open it again with browser__open, and look at it before you go on.";

const refOf = (page: string, line: string) => {
  const found = page.split("\n").find((each) => each.includes(line));

  return /\[(\w+)\]/.exec(found ?? "")?.[1] ?? expect.fail(`${line} isn't in:\n${page}`);
};

const browsing = <A, E, R>(
  pages: Pages,
  work: (here: {
    readonly base: string;
    readonly asked: ReadonlyArray<string>;
    readonly secret: ReadonlyArray<string>;
    readonly heard: ReadonlyArray<number>;
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const udp = yield* listener;
    const secret = yield* site({ "/": html("The secret") }, { secret: "", udp: 0 });
    const { base, host, asked } = yield* site(pages, { secret: secret.base, udp: udp.port });

    return yield* work({ base, asked, secret: secret.asked, heard: udp.heard }).pipe(
      Effect.provide(
        Layer.fresh(BrowserPages.layer).pipe(
          Layer.provide(BrowserProviders.layerFrom({ fallback: localBrowserReaching([host]) })),
          Layer.provide([Chrome.layerPlaywrights, SiteLimits.layer]),
          Layer.provideMerge(
            inNewDataDirectory(Layer.mergeAll(ServerDatabase, LocalFiles.layer, toListeners)),
          ),
        ),
      ),
    );
  }).pipe(Effect.scoped);

const booking = html(`<h1>Tables</h1>
<label>People <select id="people"><option>1</option><option>2</option></select></label>
<label>Name <input id="name"></label>
<button onclick="setTimeout(() => fetch('/times').then((r) => r.text()).then((t) => {
  document.querySelector('output').textContent =
    document.querySelector('#people').value + ' for ' + document.querySelector('#name').value + ': ' + t;
}), 50)">Search</button>
<output></output>
<a href="/menu" target="_blank">Menu</a>
<div style="height: 3000px"></div>`);

it.live("fills in a page the way a person would, and shows it as it is afterwards", () =>
  browsing({ "/": booking, "/times": "19:00", "/menu": html("<p>Soup</p>", "Menu") }, ({ base }) =>
    Effect.gen(function* () {
      const opened = yield* openPage.run({ url: base }, context);
      const page = wordsOf(opened);
      const id = idOf(page);

      expect(page.startsWith(`Page ${id} on Lumkin's server\nTables\n${base}/\n\n`)).toBe(true);
      expect(opened).toMatchObject({ pages: [{ url: `${base}/`, title: "Tables" }] });
      const picture = ("content" in opened ? opened.content : []).find(
        (part) => part.type === "file",
      );
      const { get } = yield* FileStore;
      const bytes = yield* Stream.mkUint8Array(
        get(picture !== undefined && "hash" in picture ? picture.hash : ""),
      );

      expect(bytes.slice(0, 3)).toEqual(new Uint8Array([0xff, 0xd8, 0xff]));

      const searched = yield* act(
        id,
        { do: "fill", on: refOf(page, "combobox"), with: "2" },
        { do: "fill", on: refOf(page, "textbox"), with: "Ann" },
        { do: "tap", on: refOf(page, "button") },
      );
      expect(searched).toContain("2 for Ann: 19:00");

      expect(idOf(searched)).toBe(id);

      const menu = yield* act(id, { do: "tap", on: refOf(searched, "link") });
      expect(idOf(menu)).not.toBe(id);
      expect(menu).toBe(
        `Page ${idOf(menu)} on Lumkin's server\nMenu\n${base}/menu\n\nAlso open:\n${id} Tables ${base}/\n\nSoup`,
      );
      expect(yield* act(idOf(menu), { do: "back" })).toMatch(
        /^The steps stopped at {"do":"back"}: there's no page before this one\n\nPage p\w+ on Lumkin's server\nMenu\n/,
      );
      const again = yield* act(id);
      expect(idOf(again)).toBe(id);
      expect(again).toContain("2 for Ann: 19:00");
      expect(yield* act(id, { do: "tap", on: "e999" }, { do: "scroll", to: "down" })).toMatch(
        /^The steps stopped at {"do":"tap","on":"e999"}: /,
      );
    }),
  ),
);

it.live("keeps several pages open, in a browser of its own for each thread", () =>
  browsing(
    {
      "/": html(`<label>Name <input></label><a href="/next">Next</a>`, "Form"),
      "/next": html("<p>Next one</p>", "Next"),
      "/closes": html(`<button onclick="window.close()">Close</button>`, "Closes"),
      "/opens": html(`<a href="/closes" target="_blank" rel="opener">Open</a>`, "Opens"),
    },
    ({ base }) =>
      Effect.gen(function* () {
        const form = yield* open(base);
        const id = idOf(form);
        yield* act(id, { do: "fill", on: refOf(form, "textbox"), with: "Ann" });

        const elsewhere = yield* open(base, side);
        expect(elsewhere).not.toContain("Also open");
        expect((yield* Effect.flip(open(base, owner))).message).toBe(
          "The browser is in use in other threads. Try again in a few minutes.",
        );

        const opens = yield* open(`${base}/opens`);
        expect(opens).toContain(`Also open:\n${id} Form ${base}/`);
        const closes = yield* act(idOf(opens), { do: "tap", on: refOf(opens, "link") });
        expect(closes).toContain("\nCloses\n");
        const after = yield* act(idOf(closes), { do: "tap", on: refOf(closes, "button") });
        expect(idOf(after)).toBe(idOf(opens));

        const filled = yield* act(id);
        expect(filled).toContain("Ann");
        const next = yield* act(id, { do: "tap", on: refOf(filled, "link") });
        expect(idOf(next)).toBe(id);
        expect(next).toContain("Next one");
        expect(yield* act(id, { do: "back" })).toContain("\nForm\n");

        const theirs = actOnPage.run({ page: id, steps: [] }, { ...context, threadId: side });
        expect((yield* Effect.flip(theirs)).message).toBe(notOpen);

        yield* Effect.forEach([1, 2, 3], () => open(base));
        yield* act(id);
        const last = yield* open(base);
        expect(last.match(/^p\w+ /gm)).toHaveLength(4);
        const looked = yield* act(id);
        expect(looked.match(/^p\w+ /gm)).toHaveLength(4);
        expect((yield* Effect.flip(act(idOf(opens)))).message).toBe(notOpen);
      }),
  ),
);

it.live("reads where a page that moves on by itself ends up", () =>
  browsing(
    {
      "/": html(`<script>setTimeout(() => location.assign("/next"), 100)</script>`, "First"),
      "/next": html(`Almost<script>setTimeout(() => location.replace("/last"), 300)</script>`),
      "/last": html("<p>Here at last</p>", "Last"),
    },
    ({ base }) =>
      Effect.gen(function* () {
        expect(withoutId(yield* open(base))).toBe(
          `Page p1 on Lumkin's server\nLast\n${base}/last\n\nHere at last`,
        );
      }),
  ),
);

it.live("only reaches public addresses, whatever a page tries", () =>
  browsing(
    {
      "/": ({ secret, udp }) =>
        html(`<p id="said">Trying</p>
<img src="${secret}/image"><iframe src="${secret}/frame"></iframe><link rel="stylesheet" href="${secret}/style">
<script>
new WebSocket("${secret.replace("http", "ws")}/socket");
const peer = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${udp}" }] });
peer.createDataChannel("x");
peer.createOffer().then((offer) => peer.setLocalDescription(offer));
fetch("${secret}/fetch", { mode: "no-cors" }).then((r) => r.text(), () => "refused")
  .then((said) => { document.querySelector("#said").textContent = "It said " + said; });
</script>`),
    },
    ({ base, secret, heard }) =>
      Effect.gen(function* () {
        const page = yield* open(base);
        expect(page).toContain("It said refused");
        yield* act(idOf(page), { do: "scroll", to: "down" });
        expect(secret).toEqual([]);
        expect(heard).toEqual([]);

        const refused = (url: string) =>
          Effect.map(Effect.flip(open(url)), ({ message }) => message);

        for (const url of ["http://localhost:8080/", "https://10.0.0.1/", "http://[::1]/"]) {
          expect(yield* refused(url)).toBe(
            `Couldn't open ${url}: Only public addresses can be reached.`,
          );
        }
        expect(yield* refused("file:///etc/passwd")).toBe(
          "file:///etc/passwd isn't an http or https URL.",
        );
        expect(yield* open(`${base}/gone`)).toContain("The site answered with status 404.");
      }),
  ),
);

it.live("says when a page's styling or scripts didn't load, and logs why", () => {
  const styling = "Some of this page's styling didn't load, so the picture may look wrong.";
  const scripts =
    "Some of this page's scripts didn't load, so parts of it may be missing or not work.";
  const logs: Array<unknown> = [];
  const keepLogs = Logger.layer([
    Logger.map(Logger.formatStructured, ({ annotations }) => logs.push(annotations["missing"])),
  ]);
  const missing = () =>
    logs.splice(0).flatMap((each) => (typeof each === "string" ? [JSON.parse(each)] : []));

  return browsing(
    {
      "/": html(`<link rel="stylesheet" href="/gone.css"><link rel="stylesheet" href="/gone.css?2">
<script src="/fine.js"></script><img src="/gone.png"><iframe src="/frame"></iframe>
<a href="/whole">Whole</a>`),
      "/frame": html(`<link rel="stylesheet" href="/gone.css">`),
      "/fine.js": "document.title = 'Ran'",
      "/whole": html(`<script src="/fine.js"></script><iframe src="/frame"></iframe>`),
      "/blocked": html(`<script src="http://10.0.0.1/blocked.js"></script>`),
      "/slow": html(`<p>Here</p><script async src="/never.js"></script>`),
      "/never.js": () => undefined,
    },
    ({ base }) =>
      Effect.gen(function* () {
        const site = new URL(base).host;
        const page = yield* open(base);
        const why = "The site answered with status 404.";

        expect(page.startsWith(`${styling}\n\nPage `)).toBe(true);
        expect(page).toContain("\nRan\n");
        expect(missing()).toEqual([[{ kind: "stylesheet", site, why }]]);
        expect(yield* act(idOf(page))).toContain(styling);
        logs.splice(0);

        const whole = yield* act(idOf(page), { do: "tap", on: refOf(page, "link") });
        expect(whole.startsWith(`Page ${idOf(page)} `)).toBe(true);
        expect(missing()).toEqual([]);

        expect(yield* open(`${base}/blocked`)).toContain(`${scripts}\n\nPage `);
        expect(missing()).toEqual([
          [{ kind: "script", site: "10.0.0.1", why: "Only public addresses can be reached." }],
        ]);

        const slow = yield* open(`${base}/slow`);
        expect(slow).toContain(`${scripts}\n\nPage `);
        expect(slow).toContain("Here");
        expect(missing()).toEqual([[{ kind: "script", site, why: "It hadn't arrived yet." }]]);
      }),
  ).pipe(Effect.provide(keepLogs));
});

it.live("says when nothing is open, and closes a page that uses too much memory", () =>
  browsing(
    {
      "/": html(
        `<button onclick="const all = []; setInterval(() => all.push(new Uint8Array(1e8).fill(1)), 20)">Go</button>`,
      ),
    },
    ({ base }) =>
      Effect.gen(function* () {
        expect((yield* Effect.flip(act("p1", { do: "back" }))).message).toBe(notOpen);
        const page = yield* open(base);
        const { message } = yield* Effect.flip(
          act(
            idOf(page),
            { do: "tap", on: refOf(page, "button") },
            ...Array.from({ length: 8 }, () => ({ do: "scroll", to: "down" }) as const),
          ),
        );
        expect(message).toBe(
          "The browser used too much memory, so it was closed with every page in it.",
        );
        expect((yield* Effect.flip(act(idOf(page), { do: "back" }))).message).toBe(notOpen);
        expect(yield* open(base)).toContain("Go");
      }),
  ),
);
