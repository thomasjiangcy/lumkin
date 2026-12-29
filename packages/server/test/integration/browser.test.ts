import { createSocket } from "node:dgram";
import { createServer } from "node:http";

import { expect, it } from "@effect/vitest";
import { Effect, Layer, Stream } from "effect";

import { Chrome } from "#browser/chrome.ts";
import { BrowserPages } from "#browser/pages.ts";
import * as LocalFiles from "#files/local.ts";
import { FileStore } from "#files/store.ts";
import { actOnPage, openPage } from "#tools/browser.ts";
import type { ToolResult } from "#tools/tool.ts";
import { inNewDataDirectory, main, ServerDatabase } from "./new-database.ts";

type Pages = Readonly<Record<string, string | ((others: Sites) => string)>>;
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
        response
          .writeHead(page === undefined ? 404 : 200, { "content-type": "text/html" })
          .end(typeof page === "function" ? page(others) : (page ?? html("Not here")));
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

const open = (url: string) => Effect.map(openPage.run({ url }, context), wordsOf);
const act = (...steps: Parameters<typeof actOnPage.run>[0]["steps"]) =>
  Effect.map(actOnPage.run({ steps }, context), wordsOf);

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
        BrowserPages.layerAlsoReaching([host]).pipe(
          Layer.provide(Chrome.layerPlaywrights),
          Layer.provideMerge(inNewDataDirectory(Layer.merge(ServerDatabase, LocalFiles.layer))),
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

      expect(page.startsWith(`Tables\n${base}/\n\n`)).toBe(true);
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
        { do: "fill", on: refOf(page, "combobox"), with: "2" },
        { do: "fill", on: refOf(page, "textbox"), with: "Ann" },
        { do: "tap", on: refOf(page, "button") },
      );
      expect(searched).toContain("2 for Ann: 19:00");

      const menu = yield* act({ do: "tap", on: refOf(searched, "link") });
      expect(menu).toBe(`Menu\n${base}/menu\n\nSoup`);
      expect(yield* act({ do: "back" })).toContain("2 for Ann: 19:00");
      expect(yield* act({ do: "back" })).toMatch(
        /^The steps stopped at {"do":"back"}: there's no page before this one\n\nTables\n/,
      );
      expect(yield* act({ do: "tap", on: "e999" }, { do: "scroll", to: "down" })).toMatch(
        /^The steps stopped at {"do":"tap","on":"e999"}: /,
      );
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
        expect(yield* open(base)).toBe(`Last\n${base}/last\n\nHere at last`);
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
        expect(yield* open(base)).toContain("It said refused");
        yield* act({ do: "scroll", to: "down" });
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

it.live("says when nothing is open, and closes a page that uses too much memory", () =>
  browsing(
    {
      "/": html(
        `<button onclick="const all = []; setInterval(() => all.push(new Uint8Array(1e8).fill(1)), 20)">Go</button>`,
      ),
    },
    ({ base }) =>
      Effect.gen(function* () {
        const notOpen =
          "The page isn't open any more. Open it again with browser__open, and look at it before you go on.";

        expect((yield* Effect.flip(act({ do: "back" }))).message).toBe(notOpen);
        const page = yield* open(base);
        const { message } = yield* Effect.flip(
          act(
            { do: "tap", on: refOf(page, "button") },
            ...Array.from({ length: 8 }, () => ({ do: "scroll", to: "down" }) as const),
          ),
        );
        expect(message).toBe("The page used too much memory, so it was closed.");
        expect((yield* Effect.flip(act({ do: "back" }))).message).toBe(notOpen);
        expect(yield* open(base)).toContain("Go");
      }),
  ),
);
