import { createServer } from "node:http";

import { expect, it } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import { TestClock } from "effect/testing";

import { Chrome } from "#browser/chrome.ts";
import { SiteLimits } from "#browser/limits.ts";
import { localBrowserReaching } from "#browser/local.ts";
import { toListeners } from "#updates.ts";
import { BrowserPages } from "#browser/pages.ts";
import { BrowserProviders } from "#browser/providers.ts";
import { Kernel } from "#connections/kernel.ts";
import * as LocalFiles from "#files/local.ts";
import { kernelBrowser } from "#kernel/browser.ts";
import { actOnPage, openPage } from "#tools/browser.ts";
import type { ToolResult } from "#tools/tool.ts";
import { goodKey, projectKey, startKernel } from "./kernel-api.ts";
import { inNewDataDirectory, main, ServerDatabase, side } from "./new-database.ts";

const context = { threadId: main, callId: "call_0" };

const wordsOf = (result: ToolResult) =>
  ("content" in result ? result.content : result)
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("");

const open = (url: string, threadId = main) =>
  Effect.map(openPage.run({ url }, { ...context, threadId }), wordsOf);
const idOf = (page: string) => /^Page (p\w+) on /m.exec(page)?.[1] ?? expect.fail(page);

const site = Effect.acquireRelease(
  Effect.promise(async () => {
    const asked: Array<string> = [];
    const server = createServer((request, response) => {
      const path = request.url ?? "/";
      const onKernel = request.headers["user-agent"] === "Kernel";
      const solved = request.headers.cookie === "solved=1";

      if (path !== "/favicon.ico") {
        asked.push(`${onKernel ? "kernel" : "home"} ${path}`);
      }
      if (path === "/challenge" && onKernel && !solved) {
        response
          .writeHead(403, { "content-type": "text/html", "cf-mitigated": "challenge" })
          .end(
            `One moment<script>setTimeout(() => { document.cookie = "solved=1"; location.reload(); }, 1500)</script>`,
          );
        return;
      }
      const refused = path === "/never" || (path !== "/" && !onKernel);

      response
        .writeHead(refused ? 403 : 200, { "content-type": "text/html" })
        .end(refused ? "Go away" : `<title>Shop</title><button>Buy</button>`);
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

const browsing = <A, E, R>(
  work: (here: {
    readonly url: string;
    readonly asked: Array<string>;
    readonly kernel: Effect.Success<typeof startKernel>;
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 day");
    const kernel = yield* startKernel;
    const { url, host, asked } = yield* site;

    yield* work({ url, asked, kernel }).pipe(
      Effect.provide(
        Layer.fresh(BrowserPages.layer).pipe(
          Layer.provide(
            BrowserProviders.layerFrom({
              fallback: Effect.map(localBrowserReaching([host]), (local) => ({
                ...local,
                limitedAs: "home",
              })),
              whenRefused: kernelBrowser,
            }),
          ),
          Layer.provide([Chrome.layerPlaywrights, SiteLimits.layer]),
          Layer.provideMerge(Kernel.layerAt(kernel.url)),
          Layer.provideMerge(
            inNewDataDirectory(Layer.mergeAll(ServerDatabase, LocalFiles.layer, toListeners)),
          ),
        ),
      ),
    );

    return kernel;
  }).pipe(
    Effect.tap(({ open }) => Effect.sync(() => expect([...open.keys()]).toEqual([]))),
    Effect.scoped,
    Effect.provide(TestClock.layer()),
  );

it.live("opens a page on Kernel when the site refuses, and keeps working on it there", () =>
  browsing(({ url, asked, kernel }) =>
    Effect.gen(function* () {
      yield* (yield* Kernel).connect(Redacted.make(goodKey));

      expect(yield* open(url)).toContain(" on Lumkin's server\n");
      expect(kernel.made).toEqual([]);

      yield* TestClock.adjust("3 seconds");
      const page = yield* open(`${url}/shop`);

      expect(page).toMatch(/^Page p\w+ on Kernel\nShop\n/);
      expect(kernel.made).toEqual([
        {
          headless: false,
          timeout_seconds: 60,
          viewport: { width: 1280, height: 900 },
          challenge_handling: { enabled: true },
          proxy: { mode: "auto" },
        },
      ]);
      expect(wordsOf(yield* actOnPage.run({ page: idOf(page), steps: [] }, context))).toContain(
        "Buy",
      );

      yield* TestClock.adjust("3 seconds");
      expect(yield* open(`${url}/shop`)).toContain(" on Kernel\n");
      expect(asked).toEqual(["home /", "home /shop", "kernel /shop", "kernel /shop"]);
      expect(kernel.made).toHaveLength(1);
    }),
  ),
);

it.live("waits on Kernel for a check that a person is there to be passed", () =>
  browsing(({ url, asked }) =>
    Effect.gen(function* () {
      yield* (yield* Kernel).connect(Redacted.make(goodKey));

      expect(yield* open(`${url}/challenge`)).toMatch(/^Page p\w+ on Kernel\nShop\n/);
      expect(asked).toEqual(["home /challenge", "kernel /challenge", "kernel /challenge"]);
    }),
  ),
);

it.live("only uses Kernel when it's connected and has free credit left, and says why not", () =>
  browsing(({ url, kernel }) =>
    Effect.gen(function* () {
      const { connect } = yield* Kernel;
      const refused = "The site refused this visit";
      const first = yield* open(`${url}/shop`);

      expect(first).toContain(refused);
      expect(first).toContain(
        "It couldn't be opened on Kernel instead: It isn't connected. Offer once, in one short line, to set it up. Only if they say yes, use settings__connect with \"browser\".",
      );
      expect(kernel.made).toEqual([]);

      yield* connect(Redacted.make(goodKey));
      kernel.account.left = "0.00";
      const held = yield* Effect.flip(open(`${url}/shop`));

      expect(held.message).toContain("127.0.0.1 refused a visit from their machines");
      expect(held.message).toContain(
        "It couldn't be opened on Kernel instead: This month's free credit on Kernel is used up.",
      );
      expect(kernel.made).toEqual([]);

      kernel.account.left = "0.01";
      expect(yield* open(`${url}/never`, side)).toContain(refused);
      yield* TestClock.adjust("3 seconds");
      expect((yield* Effect.flip(open(`${url}/shop`))).message).toContain(
        "It refused Kernel too in the last day.",
      );
      expect(kernel.made).toHaveLength(1);
    }),
  ),
);

it.live("tells a wrong key from one that only covers a project", () =>
  Effect.gen(function* () {
    const { url } = yield* startKernel;

    yield* Effect.gen(function* () {
      const { creditLeft } = yield* Kernel;

      expect(yield* creditLeft(Redacted.make(goodKey))).toBe(true);
      expect(yield* Effect.flip(creditLeft(Redacted.make("sk_wrong")))).toMatchObject({
        why: "wrong",
      });
      expect(yield* Effect.flip(creditLeft(Redacted.make(projectKey)))).toMatchObject({
        why: "one-project",
      });
    }).pipe(
      Effect.provide(Kernel.layerAt(url).pipe(Layer.provide(inNewDataDirectory(ServerDatabase)))),
    );
  }).pipe(Effect.scoped),
);
