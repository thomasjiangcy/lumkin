import { randomBytes } from "node:crypto";

import { Duration, Effect } from "effect";
import type * as Playwright from "playwright-core";

import { answerParent } from "#programs.ts";
import { killWhenOverOrAlone } from "#query/sqlite-memory-workaround.ts";
import { fill, firstLine } from "./acting.ts";
import { launch } from "./launch.ts";
import { outlineOf } from "./outline.ts";
import type { RunningBrowser } from "./providers.ts";
import { startPublicProxy } from "./public-proxy.ts";
import type { Step } from "./steps.ts";

export type Start = RunningBrowser;

export type Ask =
  | {
      readonly do: "open";
      readonly address: string;
      readonly timeZone: string;
      readonly locale: string;
    }
  | { readonly do: "act"; readonly page: string; readonly steps: ReadonlyArray<Step> };

export type Seen = {
  readonly type: "seen";
  readonly page: string;
  readonly address: string;
  readonly title: string;
  readonly contents: string;
  readonly picture: Uint8Array | undefined;
  readonly notDone: string | undefined;
};

export type OpenPage = { readonly id: string; readonly address: string; readonly title: string };

type Outcome =
  | Seen
  | { readonly type: "unseen"; readonly why: string }
  | { readonly type: "not-open" };

export type Answer = {
  readonly type: "answered";
  readonly seen: Outcome;
  readonly open: ReadonlyArray<OpenPage>;
};

type Open = { readonly id: string; readonly page: Playwright.Page; title: string };

const mostMemory = 512_000_000;
const mostPages = 5;
const viewport = { width: 1280, height: 900 };
const longestOpening = 20_000;
const longestStep = 5000;
const longestSettling = Duration.seconds(5);
const betweenMeasuring = Duration.seconds(1);
const betweenChecks = Duration.millis(50);
const checksInARow = 10;
const waitedFor = new Set(["document", "script", "stylesheet", "xhr", "fetch"]);

const noPage = "about:blank";

const goBack = async (page: Playwright.Page) => {
  const before = page.url();
  await page.goBack({ waitUntil: "domcontentloaded" });
  const now = page.url();

  if (now === noPage) {
    await page.goForward({ waitUntil: "domcontentloaded" });
  }
  if (now === before || now === noPage) {
    throw new Error("there's no page before this one");
  }
};

const take = async (page: Playwright.Page, step: Step) => {
  switch (step.do) {
    case "tap":
      return page.locator(`aria-ref=${step.on}`).click();
    case "fill":
      return fill(page.locator(`aria-ref=${step.on}`), step.with);
    case "press":
      return page.keyboard.press(step.key);
    case "scroll":
      return page.mouse.wheel(0, (step.to === "down" ? 0.9 : -0.9) * viewport.height);
    case "back":
      return goBack(page);
  }
};

const seenOn = async (open: Open, notDone: string | undefined): Promise<Seen> => {
  const { id, page } = open;
  open.title = await page.title();

  return {
    type: "seen",
    page: id,
    address: page.url(),
    title: open.title,
    contents: outlineOf(await page.ariaSnapshotJSON({ mode: "ai" })),
    picture: await page
      .screenshot({ type: "jpeg", quality: 70, timeout: longestStep })
      .catch(() => undefined),
    notDone,
  };
};

const pageOf = (request: Playwright.Request) => {
  try {
    return request.frame().page();
  } catch {
    return undefined;
  }
};

const whyNotOpened = (error: unknown, address: string, refused: string | undefined) => {
  const said = firstLine(error);

  return said.includes("Download is starting")
    ? `${address} is a file to download, not a page.`
    : `Couldn't open ${address}: ${refused ?? said.replace(/^page\.goto: /, "").replace(` at ${address}`, "")}`;
};

export const answer = answerParent<Start, Ask, Answer>(async ({ launch: here }) => {
  await killWhenOverOrAlone(mostMemory);
  const proxy = await startPublicProxy(here.alsoReach);
  const { browser, overMemory } = await launch(
    here,
    [
      "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--disable-quic",
    ],
    proxy.address,
  );
  const pages = new Map<string, Open>();
  const waiting = new Set<Playwright.Request>();
  let context: Playwright.BrowserContext | undefined;

  const usedNow = (open: Open) => {
    pages.delete(open.id);
    pages.set(open.id, open);
  };

  const newContext = async ({ timeZone, locale }: Extract<Ask, { do: "open" }>) => {
    const made = await browser.newContext({
      viewport,
      timezoneId: timeZone,
      locale,
      acceptDownloads: false,
      serviceWorkers: "block",
    });

    made.setDefaultTimeout(longestStep);
    made.on("page", (page) => {
      const open = { id: `p${randomBytes(4).toString("hex")}`, page, title: "" };

      pages.set(open.id, open);
      page.on("close", () => pages.delete(open.id));
    });
    made.on("request", (request) => {
      if (waitedFor.has(request.resourceType())) {
        waiting.add(request);
      }
    });
    made.on("requestfinished", (request) => waiting.delete(request));
    made.on("requestfailed", (request) => waiting.delete(request));

    return made;
  };

  const settled = (before: ReadonlySet<Playwright.Page>) =>
    Effect.gen(function* () {
      const isQuiet = () =>
        [...waiting].every((request) => {
          const page = pageOf(request);

          return page !== undefined && before.has(page);
        });

      for (let quiet = 0; quiet < checksInARow; quiet = isQuiet() ? quiet + 1 : 0) {
        yield* Effect.sleep(betweenChecks);
      }
    }).pipe(Effect.timeoutOption(longestSettling));
  const allBut = (one: Open | undefined) =>
    new Set([...pages.values()].filter((open) => open !== one).map(({ page }) => page));

  const seen = (open: Open, notDone: string | undefined) =>
    Effect.tryPromise(() => seenOn(open, notDone)).pipe(
      Effect.tapError(() => settled(allBut(open))),
      Effect.retry({ times: 2 }),
      Effect.catch(({ cause }) =>
        Effect.succeed<Outcome>({
          type: "unseen",
          why: `The page couldn't be read: ${firstLine(cause)}`,
        }),
      ),
    );
  const closeUnused = Effect.promise(() =>
    Promise.all([...pages.values()].slice(0, -mostPages).map(({ page }) => page.close())),
  );

  const open = Effect.fnUntraced(function* (ask: Extract<Ask, { do: "open" }>) {
    const url = new URL(ask.address);
    const others = allBut(undefined);
    const page = yield* Effect.promise(async () => (context ??= await newContext(ask)).newPage());

    waiting.clear();
    const status = yield* Effect.tryPromise({
      try: async () => {
        const response = await page.goto(url.href, {
          waitUntil: "domcontentloaded",
          timeout: longestOpening,
        });

        return response?.status() ?? 200;
      },
      catch: (error): Outcome => ({
        type: "unseen",
        why: whyNotOpened(error, url.href, proxy.whyRefused(url)),
      }),
    }).pipe(Effect.tapError(() => Effect.promise(() => page.close())));
    yield* settled(others);
    const opened = [...pages.values()].find((open) => open.page === page);

    return opened === undefined
      ? ({ type: "unseen", why: `${url.href} closed itself.` } satisfies Outcome)
      : yield* seen(opened, status < 400 ? undefined : `The site answered with status ${status}.`);
  });

  const act = Effect.fnUntraced(function* ({ page: id, steps }: Extract<Ask, { do: "act" }>) {
    const on = pages.get(id);

    if (on === undefined) {
      return { type: "not-open" } satisfies Outcome;
    }
    usedNow(on);
    const others = allBut(on);
    let notDone: string | undefined;

    for (const step of steps) {
      waiting.clear();
      notDone = yield* Effect.promise(() =>
        take(on.page, step).then(
          () => undefined,
          (error: unknown) => `The steps stopped at ${JSON.stringify(step)}: ${firstLine(error)}`,
        ),
      );
      if (notDone !== undefined) {
        break;
      }
      yield* settled(others);
    }
    const inFront = [...pages.values()].at(-1);

    return inFront === undefined
      ? ({ type: "not-open" } satisfies Outcome)
      : yield* seen(inFront, notDone);
  });

  Effect.runFork(
    Effect.andThen(
      overMemory(betweenMeasuring),
      Effect.sync(() => process.kill(process.pid, "SIGKILL")),
    ),
  );

  return (ask) =>
    (ask.do === "open" ? open(ask).pipe(Effect.catch(Effect.succeed)) : act(ask)).pipe(
      Effect.tap(closeUnused),
      Effect.map((seen) => ({
        type: "answered",
        seen,
        open: [...pages.values()].map(({ id, page, title }) => ({
          id,
          address: page.url(),
          title,
        })),
      })),
    );
});
