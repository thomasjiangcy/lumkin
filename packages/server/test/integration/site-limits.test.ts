import { createServer } from "node:http";
import { setTimeout } from "node:timers/promises";

import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";

import { Chrome } from "#browser/chrome.ts";
import { type HeldBack, makeLimits, SiteLimits, type Visited } from "#browser/limits.ts";
import { localBrowserReaching } from "#browser/local.ts";
import { BrowserPages } from "#browser/pages.ts";
import { BrowserProviders } from "#browser/providers.ts";
import { Control } from "#control/control.ts";
import * as LocalFiles from "#files/local.ts";
import { claimThread, releaseClaim } from "#thread/claims.ts";
import { addToQueue } from "#thread/queue.ts";
import { actOnPage, openPage } from "#tools/browser.ts";
import type { ToolResult } from "#tools/tool.ts";
import { toListeners } from "#updates.ts";
import { takeInputs } from "./queueing.ts";
import { inNewDataDirectory, main, owner, ServerDatabase, side } from "./new-database.ts";

const shop = "https://www.shop.example/a";

const answering = (address: string, refused = false) => Effect.succeed({ address, refused });

const limited = Layer.provideMerge(TestClock.layer(), inNewDataDirectory(ServerDatabase));

const opener = Effect.map(makeLimits, ({ opening, acting }) => {
  const past = <A, E, R>(visit: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const visiting = yield* Effect.forkChild(visit, { startImmediately: true });
      yield* Effect.promise(() => setTimeout(20));
      yield* TestClock.adjust("3 seconds");

      return yield* Fiber.join(visiting);
    });

  return {
    open: <E, R>(
      address: string,
      visit: Effect.Effect<Visited, E, R>,
      { anyway, place = "home" }: { anyway?: string; place?: string } = {},
    ) => past(opening(place, address, anyway, Effect.void, visit)),
    act: <E, R>(address: string, visit: Effect.Effect<Visited, E, R>) =>
      past(acting("home", address, visit)),
    opening,
  };
});

const why = <A, E, R>(visit: Effect.Effect<A, E | HeldBack, R>) => Effect.flip(visit);

it.live("leaves a site that refused alone for a day, also after a restart, but no other", () =>
  Effect.gen(function* () {
    const before = yield* opener;
    yield* before.open(shop, answering(shop, true));

    const { open, act } = yield* opener;
    const refused = { _tag: "HeldBack", why: "refused", site: "shop.example" };

    expect(yield* why(open("https://shop.example/b", answering(shop)))).toMatchObject(refused);
    expect(yield* why(act(shop, answering(shop)))).toMatchObject(refused);
    yield* open("https://other.example/", answering("https://other.example/"));
    yield* open(shop, answering(shop), { place: "elsewhere" });

    yield* TestClock.adjust("1 day");
    yield* open(shop, answering(shop));
  }).pipe(Effect.provide(limited)),
);

it.live("tries a site that refused once for each message, and goes on if it's let in", () =>
  Effect.gen(function* () {
    const { open } = yield* opener;
    yield* open(shop, answering(shop, true));

    yield* open(shop, answering(shop, true), { anyway: "first" });
    expect(yield* why(open(shop, answering(shop), { anyway: "first" }))).toMatchObject({
      triedAnyway: true,
    });
    yield* Effect.flip(open(shop, Effect.fail("no answer"), { anyway: "second" }));
    expect(yield* why(open(shop, answering(shop)))).toMatchObject({ why: "refused" });

    yield* open(shop, answering(shop), { anyway: "third" });
    yield* open(shop, answering(shop));
  }).pipe(Effect.provide(limited)),
);

it.live("opens one page of a site at a time, a few seconds apart", () =>
  Effect.gen(function* () {
    const { opening } = yield* opener;
    const order: Array<string> = [];
    const letGo = yield* Deferred.make<void>();
    const visit = (name: string, until: Effect.Effect<void> = Effect.void) =>
      Effect.forkChild(
        opening(
          "home",
          shop,
          undefined,
          Effect.void,
          Effect.gen(function* () {
            order.push(name);
            yield* until;

            return { address: shop, refused: false };
          }),
        ),
        { startImmediately: true },
      );
    const waited = Effect.promise(() => setTimeout(30));

    const first = yield* visit("first", Deferred.await(letGo));
    const second = yield* visit("second");
    yield* waited;
    yield* TestClock.adjust("1 minute");
    expect(order).toEqual(["first"]);

    yield* Deferred.succeed(letGo, undefined);
    yield* Fiber.join(first);
    yield* waited;
    yield* TestClock.adjust("2 seconds");
    expect(order).toEqual(["first"]);
    yield* TestClock.adjust("1 second");
    yield* Fiber.join(second);
    expect(order).toEqual(["first", "second"]);
  }).pipe(Effect.provide(limited)),
);

it.live("stops after a hundred pages of a site in a day, and keeps no more than a day", () =>
  Effect.gen(function* () {
    const { open, act } = yield* opener;
    const control = yield* Control;
    const kept = Effect.map(control`select site from site_visits`, (rows) => rows.length);

    yield* open(shop, answering(shop));
    yield* act(shop, answering(shop));
    expect(yield* kept).toBe(1);
    yield* act(shop, answering(`${shop}/next`));
    expect(yield* kept).toBe(2);

    yield* control`
      with recursive n(i) as (select 1 union all select i + 1 from n where i < 98)
      insert into site_visits (site, place, opened_at, refused)
      select site, place, opened_at, 0 from n, (select * from site_visits limit 1)
    `;
    expect(yield* why(open(shop, answering(shop)))).toMatchObject({ why: "too-many" });
    yield* act(shop, answering(shop));
    yield* open(shop, answering(shop), { anyway: "message" });
    expect(yield* why(open(shop, answering(shop)))).toMatchObject({ why: "too-many" });

    yield* TestClock.adjust("25 hours");
    yield* open(shop, answering(shop));
    expect(yield* kept).toBe(1);
  }).pipe(Effect.provide(limited)),
);

it.live("remembers the site that refused when another one led there", () =>
  Effect.gen(function* () {
    const { open } = yield* opener;
    const link = "https://link.example/1";

    yield* open(link, answering(shop, true));
    expect(yield* why(open(shop, answering(shop)))).toMatchObject({ site: "shop.example" });
    yield* open(link, answering("https://other.example/"));
  }).pipe(Effect.provide(limited)),
);

const said = Effect.fnUntraced(function* (text: string, automationId?: string) {
  const data = { authorId: owner, content: [{ type: "text" as const, text }] };

  yield* addToQueue(
    main,
    automationId === undefined
      ? { kind: "message", data }
      : { kind: "automation", data: { ...data, automationId } },
  );
  const claim = yield* Effect.flatMap(claimThread(), Effect.fromOption);
  yield* takeInputs(claim);
  yield* releaseClaim(claim);
});

const wordsOf = (result: ToolResult) =>
  ("content" in result ? result.content : result)
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("");

it.live("tells a refusal from a page, and tries again only when the person asks", () =>
  Effect.gen(function* () {
    let lets = false;
    const asked: Array<string> = [];
    const server = yield* Effect.acquireRelease(
      Effect.promise(async () => {
        const made = createServer((request, response) => {
          const checks = request.url === "/checks" && asked.at(-1) !== "/checks";

          asked.push(request.url ?? "");
          if (checks) {
            response
              .writeHead(503, { "content-type": "text/html", "cf-mitigated": "challenge" })
              .end("<script>setTimeout(() => location.reload(), 50)</script>Checking");
          } else {
            response
              .writeHead(lets || checks || request.url === "/checks" ? 200 : 403, {
                "content-type": "text/html",
              })
              .end(`<p>${lets ? "Welcome" : "Hello"}</p><a href="/next">Next</a>`);
          }
        });
        await new Promise<void>((resolve) => made.listen(0, "127.0.0.1", resolve));

        return made;
      }),
      (made) =>
        Effect.sync(() => {
          made.closeAllConnections();
          made.close();
        }),
    );
    const address = server.address();
    const host = `127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
    const context = { threadId: main, callId: "call_0" };

    yield* Effect.gen(function* () {
      const open = (path: string, try_anyway = false) =>
        Effect.map(openPage.run({ url: `http://${host}${path}`, try_anyway }, context), wordsOf);
      const failure = (visit: ReturnType<typeof open>) =>
        Effect.map(Effect.flip(visit), ({ message }) => message);

      const passed = yield* open("/checks");
      expect(passed).toContain("Hello");
      expect(passed).not.toContain("refused");

      const refused = yield* open("/");
      expect(refused).toContain("The site refused this visit");
      const page = /Page (p\w+) on/.exec(refused)?.[1] ?? "";
      const visits = asked.length;

      expect(yield* failure(open("/"))).toContain("127.0.0.1 refused a visit from their machines");
      expect(
        (yield* Effect.flip(actOnPage.run({ page, steps: [{ do: "back" }] }, context))).message,
      ).toContain("127.0.0.1 refused a visit from their machines");
      expect(yield* failure(open("/", true))).toContain("only works while you're answering");
      yield* said("Every morning", side);
      expect(yield* failure(open("/", true))).toContain("only works while you're answering");
      expect(asked).toHaveLength(visits);

      yield* said("Try it anyway");
      expect(yield* open("/", true)).toContain("The site refused this visit");
      expect(yield* failure(open("/", true))).toContain("already tried anyway");

      lets = true;
      yield* said("Once more");
      expect(yield* open("/", true)).toContain("Welcome");
      expect(yield* open("/")).toContain("Welcome");
    }).pipe(
      Effect.provide(
        Layer.fresh(BrowserPages.layer).pipe(
          Layer.provide(
            BrowserProviders.layerFrom({
              fallback: Effect.map(localBrowserReaching([host]), (local) => ({
                ...local,
                limitedAs: "home",
              })),
            }),
          ),
          Layer.provide([Chrome.layerPlaywrights, SiteLimits.layer]),
          Layer.provideMerge(
            inNewDataDirectory(Layer.mergeAll(ServerDatabase, LocalFiles.layer, toListeners)),
          ),
        ),
      ),
    );
  }).pipe(Effect.scoped),
);
