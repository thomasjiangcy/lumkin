import { createServer } from "node:http";

import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer } from "effect";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { TestClock } from "effect/testing";

import { Chrome } from "#browser/chrome.ts";
import { SiteLimits } from "#browser/limits.ts";
import { localBrowserReaching } from "#browser/local.ts";
import { BrowserPages } from "#browser/pages.ts";
import { BrowserProviders } from "#browser/providers.ts";
import { type Browser, startBrowser } from "#browser/running.ts";
import { Control } from "#control/control.ts";
import { machineBrowser } from "#machines/browser.ts";
import { allMachines } from "#machines/machines.ts";
import { lumkin, Stopped } from "#programs.ts";
import { actOnPage, openPage } from "#tools/browser.ts";
import type { ToolResult } from "#tools/tool.ts";
import { passing, TestServer } from "./machine-server.ts";
import { main, side } from "./new-database.ts";
import { machine } from "./online-machine.ts";

const context = { threadId: main, callId: "call_0" };

const wordsOf = (result: ToolResult) =>
  ("content" in result ? result.content : result)
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("");

const open = (url: string, threadId = main) =>
  Effect.map(openPage.run({ url }, { ...context, threadId }), wordsOf);
const look = (page: string) =>
  Effect.map(actOnPage.run({ page: idOf(page), steps: [] }, context), wordsOf);
const idOf = (page: string) => /^Page (p\w+) on /m.exec(page)?.[1] ?? expect.fail(page);

const visits = Effect.flatMap(
  Control,
  (control) => control`select site, place, refused from site_visits order by rowid`,
);

const site = Effect.acquireRelease(
  Effect.promise(async () => {
    const asked: Array<string> = [];
    const server = createServer((request, response) => {
      const { pathname } = new URL(request.url ?? "/", "http://here");

      asked.push(pathname);
      response
        .writeHead(pathname === "/no" ? 403 : 200, { "content-type": "text/html" })
        .end("<p>Hello</p>");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const host = `127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;

    return { server, asked, host, url: `http://${host}` };
  }),
  ({ server }) =>
    Effect.sync(() => {
      server.closeAllConnections();
      server.close();
    }),
);

const browserReaching = Effect.fnUntraced(function* (host: string) {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();

  return yield* startBrowser(lumkin("browser"), {
    type: "own",
    launch: { runtime: folder, executable: undefined, folder, alsoReach: [host] },
  });
}, Effect.provide(NodeServices.layer));

const browsing = <A, E, R>(
  work: (site: {
    readonly url: string;
    readonly asked: ReadonlyArray<string>;
    readonly browser: Browser;
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 day");
    const { url, host, asked } = yield* site;
    const browser = yield* browserReaching(host);

    return yield* work({ url, asked, browser }).pipe(
      Effect.provide(
        Layer.fresh(BrowserPages.layer).pipe(
          Layer.provide(
            BrowserProviders.layerFrom({
              preferred: machineBrowser,
              fallback: localBrowserReaching([host]),
            }),
          ),
          Layer.provide([Chrome.layerPlaywrights, SiteLimits.layer]),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(TestServer));

it.live("opens pages on a machine, in one sandbox for each thread, and within the limits", () =>
  browsing(({ url, asked, browser }) =>
    Effect.gen(function* () {
      const optiplex = yield* machine("optiplex", { browser });
      const page = yield* open(url);

      expect(page).toContain(" on optiplex\n");
      expect(page).toContain("Hello");
      expect(yield* optiplex.heard).toBe("asked");

      yield* TestClock.adjust("3 seconds");
      expect(yield* open(`${url}/no`)).toContain("The site refused this visit");
      expect(yield* look(page)).toContain("Hello");
      expect(yield* optiplex.asks).toBe(0);

      expect((yield* Effect.flip(open(url, side))).message).toContain(
        "127.0.0.1 refused a visit from their machines",
      );
      expect(asked).toEqual(["/", "/no"]);
      expect(yield* visits).toEqual([
        { site: "127.0.0.1", place: "home", refused: 0 },
        { site: "127.0.0.1", place: "home", refused: 1 },
      ]);

      yield* TestClock.adjust("5 minutes");
      expect(yield* optiplex.heard).toBe("asked");
      expect(yield* optiplex.heard).toBe("deleted");
    }),
  ),
);

it.live("uses the server's browser when there's no machine, or its browser doesn't start", () =>
  browsing(({ url, browser }) =>
    Effect.gen(function* () {
      expect(yield* open(url)).toContain(" on Lumkin's server\n");

      const broken = yield* machine("broken", {
        browser: {
          ...browser,
          act: () => Effect.fail(new Stopped({ message: "It stopped with 1" })),
        },
      });

      expect(yield* open(url, side)).toContain(" on Lumkin's server\n");
      expect(yield* broken.heard).toBe("asked");
      expect(yield* broken.heard).toBe("deleted");
      expect(yield* visits).toEqual([]);
    }),
  ),
);

it.live("closes its pages when the machine leaves, and opens the next one elsewhere", () =>
  browsing(({ url, asked, browser }) =>
    Effect.gen(function* () {
      const optiplex = yield* machine("optiplex", { browser });
      const page = yield* open(url);
      expect(page).toContain(" on optiplex\n");

      yield* optiplex.leave;
      yield* Effect.repeat(Effect.andThen(passing, allMachines()), {
        until: (all) => all.every(({ online }) => !online),
      });
      yield* passing;
      expect(yield* open(url)).toContain(" on Lumkin's server\n");
      expect((yield* Effect.flip(look(page))).message).toContain("That page isn't open any more");
      expect(asked).toEqual(["/", "/"]);
    }),
  ),
);

it.live("doesn't open a page again elsewhere when its browser stops on the way", () =>
  browsing(({ url, asked, browser }) =>
    Effect.gen(function* () {
      yield* machine("optiplex", {
        browser: {
          ...browser,
          open: (page) =>
            Effect.andThen(
              browser.open(page),
              Effect.fail(new Stopped({ message: "It stopped with 137", signal: "SIGKILL" })),
            ),
        },
      });

      expect((yield* Effect.flip(open(url))).message).toBe(
        "The browser used too much memory, so it was closed with every page in it.",
      );
      expect(asked).toEqual(["/"]);
      expect(yield* visits).toEqual([{ site: "127.0.0.1", place: "home", refused: null }]);
    }),
  ),
);
