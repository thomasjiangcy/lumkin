import { Duration, Effect } from "effect";
import type * as Playwright from "playwright-core";

import { answerParent } from "#programs.ts";
import { killWhenOverOrAlone } from "#query/sqlite-memory-workaround.ts";
import { fill, firstLine } from "./acting.ts";
import { type Installed, launch } from "./launch.ts";
import { outlineOf } from "./outline.ts";
import { startPublicProxy } from "./public-proxy.ts";
import type { Step } from "./steps.ts";

export type Start = Installed & {
  readonly alsoReach: ReadonlyArray<string>;
};

export type Ask =
  | {
      readonly do: "open";
      readonly address: string;
      readonly timeZone: string;
      readonly locale: string;
    }
  | { readonly do: "act"; readonly steps: ReadonlyArray<Step> };

export type Seen = {
  readonly type: "seen";
  readonly address: string;
  readonly title: string;
  readonly contents: string;
  readonly picture: Uint8Array | undefined;
  readonly notDone: string | undefined;
};

export type Answer = Seen | { readonly type: "unseen"; readonly why: string };

const mostMemory = 512_000_000;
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

  if (now !== before && now !== noPage) {
    return;
  }
  if (page.context().pages().length > 1) {
    await page.close();
    return;
  }
  if (now === noPage) {
    await page.goForward({ waitUntil: "domcontentloaded" });
  }
  throw new Error("there's no page before this one");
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

const seenOn = async (page: Playwright.Page, notDone: string | undefined): Promise<Seen> => ({
  type: "seen",
  address: page.url(),
  title: await page.title(),
  contents: outlineOf(await page.ariaSnapshotJSON({ mode: "ai" })),
  picture: await page
    .screenshot({ type: "jpeg", quality: 70, timeout: longestStep })
    .catch(() => undefined),
  notDone,
});

const whyNotOpened = (error: unknown, address: string, refused: string | undefined) => {
  const said = firstLine(error);

  return said.includes("Download is starting")
    ? `${address} is a file to download, not a page.`
    : `Couldn't open ${address}: ${refused ?? said.replace(/^page\.goto: /, "").replace(` at ${address}`, "")}`;
};

export const answer = answerParent<Start, Ask, Answer>(async (start) => {
  await killWhenOverOrAlone(mostMemory);
  const proxy = await startPublicProxy(start.alsoReach);
  const { browser, overMemory } = await launch(
    start,
    [
      "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--disable-quic",
    ],
    proxy.address,
  );
  const waiting = new Set<Playwright.Request>();
  let context: Playwright.BrowserContext | undefined;

  const newContext = async ({ timeZone, locale }: Extract<Ask, { do: "open" }>) => {
    const made = await browser.newContext({
      viewport,
      timezoneId: timeZone,
      locale,
      acceptDownloads: false,
      serviceWorkers: "block",
    });

    made.setDefaultTimeout(longestStep);
    made.on("request", (request) => {
      if (waitedFor.has(request.resourceType())) {
        waiting.add(request);
      }
    });
    made.on("requestfinished", (request) => waiting.delete(request));
    made.on("requestfailed", (request) => waiting.delete(request));

    return made;
  };

  const settled = Effect.gen(function* () {
    for (let quiet = 0; quiet < checksInARow; quiet = waiting.size === 0 ? quiet + 1 : 0) {
      yield* Effect.sleep(betweenChecks);
    }
  }).pipe(Effect.timeoutOption(longestSettling));
  const seen = (page: Playwright.Page, notDone: string | undefined) =>
    Effect.tryPromise(() => seenOn(page, notDone)).pipe(
      Effect.tapError(() => settled),
      Effect.retry({ times: 2 }),
      Effect.catch(({ cause }) =>
        Effect.succeed<Answer>({
          type: "unseen",
          why: `The page couldn't be read: ${firstLine(cause)}`,
        }),
      ),
    );
  const inFront = () => context?.pages().at(-1);

  const open = Effect.fnUntraced(function* (ask: Extract<Ask, { do: "open" }>) {
    const url = new URL(ask.address);
    const page = yield* Effect.promise(async () => {
      context ??= await newContext(ask);
      const before = context.pages();
      const page = await context.newPage();
      await Promise.all(before.map((other) => other.close()));

      return page;
    });

    waiting.clear();
    const status = yield* Effect.tryPromise({
      try: async () => {
        const response = await page.goto(url.href, {
          waitUntil: "domcontentloaded",
          timeout: longestOpening,
        });

        return response?.status() ?? 200;
      },
      catch: (error): Answer => ({
        type: "unseen",
        why: whyNotOpened(error, url.href, proxy.whyRefused(url)),
      }),
    }).pipe(Effect.tapError(() => Effect.promise(() => page.close())));
    yield* settled;

    return yield* seen(page, status < 400 ? undefined : `The site answered with status ${status}.`);
  });

  const act = Effect.fnUntraced(function* (steps: ReadonlyArray<Step>) {
    let notDone: string | undefined;

    for (const step of steps) {
      const page = inFront();

      if (page === undefined) {
        break;
      }
      waiting.clear();
      notDone = yield* Effect.promise(() =>
        take(page, step).then(
          () => undefined,
          (error: unknown) => `The steps stopped at ${JSON.stringify(step)}: ${firstLine(error)}`,
        ),
      );
      if (notDone !== undefined) {
        break;
      }
      yield* settled;
    }
    const page = inFront();

    return page === undefined
      ? ({ type: "unseen", why: "No page is open." } satisfies Answer)
      : yield* seen(page, notDone);
  });

  Effect.runFork(
    Effect.andThen(
      overMemory(betweenMeasuring),
      Effect.sync(() => process.kill(process.pid, "SIGKILL")),
    ),
  );

  return (ask) =>
    ask.do === "open" ? open(ask).pipe(Effect.catch(Effect.succeed)) : act(ask.steps);
});
