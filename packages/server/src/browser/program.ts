import { randomBytes } from "node:crypto";

import {
  Cause,
  Deferred,
  Duration,
  Effect,
  Layer,
  Schedule,
  Schema,
  Scope,
  Semaphore,
  Stream,
} from "effect";
import { RpcSerialization, RpcServer } from "effect/rpc";
import type * as Playwright from "playwright-core";

import { type PageSize, Pointing, type ToBrowser, type Typing, Viewing } from "@lumkin/api/live.ts";
import { giveWay, Stopped } from "#programs.ts";
import { killWhenOverOrAlone } from "#query/sqlite-memory-workaround.ts";
import { fill, firstLine } from "./acting.ts";
import { connectTo } from "./connect.ts";
import { type Control, control } from "./control.ts";
import { fieldsOf } from "./fields.ts";
import { type Installed, launch } from "./launch.ts";
import { type LiveView, liveView } from "./live.ts";
import { pageItself, pageOf, missingFiles } from "./missing.ts";
import { outlineOf, refsOfSecrets } from "./outline.ts";
import { startPublicProxy } from "./public-proxy.ts";
import { isChallenge, isRefusal } from "./refusals.ts";
import {
  type Act,
  type Answer,
  BrowserRpcs,
  type Elsewhere,
  type HandedBack,
  type Open,
  type Outcome,
  type RunningBrowser,
  type Seen,
} from "./rpcs.ts";
import { noPage, screenOn, usualScreen } from "./screen.ts";
import type { Step } from "./steps.ts";

type Tab = { readonly id: string; readonly page: Playwright.Page; title: string };

const mostMemory = 512_000_000;
const mostPages = 5;
const longestOpening = 20_000;
const longestStep = 5000;
const longestSettling = Duration.seconds(5);
const longestChallenge = Duration.seconds(30);
const longestRefusal = Duration.seconds(5);
const betweenMeasuring = Duration.seconds(1);
const betweenChecks = Duration.millis(50);
const checksInARow = 10;
const longestFinding = 500;
const pauseToFollow = Duration.millis(400);
const betweenShowing = Duration.millis(80);
const waitedFor = new Set(["document", "script", "stylesheet", "xhr", "fetch"]);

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
      return page.mouse.wheel(0, (step.to === "down" ? 0.9 : -0.9) * usualScreen.height);
    case "back":
      return goBack(page);
  }
};

const seenOn = async (
  open: Tab,
  secrets: ReadonlySet<string>,
  refused: boolean,
  missing: Seen["missing"],
  notDone: string | undefined,
): Promise<Seen> => {
  const { id, page } = open;
  open.title = await page.title();
  const snapshot = await page.ariaSnapshotJSON({ mode: "ai" });

  return {
    type: "seen",
    page: id,
    address: page.url(),
    title: open.title,
    contents: outlineOf(snapshot, secrets),
    picture: await page
      .screenshot({
        type: "jpeg",
        quality: 70,
        timeout: longestStep,
        maskColor: "gray",
        mask: refsOfSecrets(snapshot, secrets).map((ref) => page.locator(`aria-ref=${ref}`)),
      })
      .catch(() => undefined),
    refused,
    missing,
    notDone,
  };
};

const whyNotOpened = (error: unknown, address: string, refused: string | undefined) => {
  const said = firstLine(error);

  return said.includes("Download is starting")
    ? `${address} is a file to download, not a page.`
    : `Couldn't open ${address}: ${refused ?? said.replace(/^page\.goto: /, "").replace(` at ${address}`, "")}`;
};

const ownBrowser = async (here: Installed & { readonly alsoReach: ReadonlyArray<string> }) => {
  const proxy = await startPublicProxy(here.alsoReach);
  const hasScreen = here.display !== undefined;
  const { browser, overMemory } = await launch(
    here,
    [
      ...(hasScreen ? ["--kiosk"] : []),
      "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--disable-quic",
    ],
    proxy.address,
  );

  Effect.runFork(
    Effect.andThen(
      overMemory(betweenMeasuring),
      Effect.sync(() => process.kill(process.pid, "SIGKILL")),
    ),
  );

  return {
    newContext: ({ timeZone, locale }: Open) =>
      browser.newContext({
        viewport: hasScreen ? null : usualScreen,
        timezoneId: timeZone,
        locale,
        acceptDownloads: false,
        serviceWorkers: "block",
      }),
    whyRefused: proxy.whyRefused,
    getsPastChallenges: false,
  };
};

const browserElsewhere = async (there: Elsewhere) => {
  const context = await connectTo(there);

  return {
    newContext: async () => context,
    whyRefused: () => undefined,
    getsPastChallenges: true,
  };
};

const pressKey = async (page: Playwright.Page, key: string) => {
  try {
    await page.keyboard.press(key);
  } catch (error) {
    if (Array.from(key).length !== 1) {
      throw error;
    }
    await page.keyboard.insertText(key);
  }
};

const spotOf = async (page: Playwright.Page, step: Step) => {
  if (step.do !== "tap" && step.do !== "fill") {
    return null;
  }
  const on = page.locator(`aria-ref=${step.on}`);

  await on.scrollIntoViewIfNeeded({ timeout: longestFinding });
  const box = await on.boundingBox({ timeout: longestFinding });

  return box === null ? null : { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

const isViewing = Schema.is(Viewing);
const isPointing = Schema.is(Pointing);

const start = async (running: RunningBrowser, live: LiveView, who: Control) => {
  await killWhenOverOrAlone(mostMemory);
  const display = running.type === "own" ? running.launch.display : undefined;
  const screen = display === undefined ? undefined : screenOn(display);
  await screen?.asUsual([]);
  const { newContext, whyRefused, getsPastChallenges } =
    running.type === "own"
      ? await ownBrowser(running.launch)
      : await browserElsewhere(running.connect);
  const pages = new Map<string, Tab>();
  const waiting = new Set<Playwright.Request>();
  const refusing = new WeakMap<Playwright.Page, "challenge" | "refusal">();
  const missing = missingFiles(whyRefused);
  const fields = fieldsOf();
  const typing = await Effect.runPromise(Semaphore.make(1));
  let context: Playwright.BrowserContext | undefined;

  const putInFront = (page: Playwright.Page) =>
    screen === undefined
      ? Effect.void
      : Effect.ignore(Effect.tryPromise(() => screen.putInFront(page)));
  const inFront = () => [...pages.values()].at(-1);

  const usedNow = (open: Tab) => {
    pages.delete(open.id);
    pages.set(open.id, open);
  };

  const watchedContext = async (ask: Open) => {
    const made = await newContext(ask);

    made.setDefaultTimeout(longestStep);
    missing.watch(made);
    made.on("page", (page) => {
      const open = { id: `p${randomBytes(4).toString("hex")}`, page, title: "" };

      pages.set(open.id, open);
      page.on("close", () => {
        const wasInFront = inFront() === open;

        pages.delete(open.id);
        const next = inFront();

        if (wasInFront && next !== undefined && who.isTaken()) {
          Effect.runFork(putInFront(next.page));
        }
      });
      page.on("framenavigated", (frame) => {
        if (frame === page.mainFrame() && inFront() === open) {
          Effect.runFork(live.show({ address: page.url() }));
        }
      });
      Effect.runFork(putInFront(page));
    });
    made.on("request", (request) => {
      if (waitedFor.has(request.resourceType())) {
        waiting.add(request);
      }
    });
    made.on("response", (response) => {
      const request = response.request();
      const page = request.isNavigationRequest() ? pageItself(request) : undefined;

      if (page === undefined) {
        return;
      }
      if (isRefusal(response.status(), response.headers())) {
        refusing.set(page, isChallenge(response.headers()) ? "challenge" : "refusal");
      } else {
        refusing.delete(page);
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
  const allBut = (one: Tab | undefined) =>
    new Set([...pages.values()].filter((open) => open !== one).map(({ page }) => page));

  const letIn = Effect.fnUntraced(function* (
    page: Playwright.Page,
    others: ReadonlySet<Playwright.Page>,
  ) {
    const how = refusing.get(page);

    if (!getsPastChallenges || how === undefined) {
      return false;
    }
    yield* Effect.sleep(betweenChecks).pipe(
      Effect.repeat({ until: () => !refusing.has(page) || page.isClosed() }),
      Effect.timeoutOption(how === "challenge" ? longestChallenge : longestRefusal),
    );
    yield* settled(others);

    return !refusing.has(page);
  });

  const seen = (open: Tab, notDone: string | undefined) =>
    Effect.tryPromise(async () =>
      seenOn(
        open,
        who.wasTaken() ? await fields.secrets(open.page) : new Set(),
        refusing.has(open.page),
        missing.on(open.page),
        notDone,
      ),
    ).pipe(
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

  const open = Effect.fnUntraced(function* (ask: Open) {
    const url = new URL(ask.address);
    const others = allBut(undefined);
    const page = yield* Effect.promise(async () =>
      (context ??= await watchedContext(ask)).newPage(),
    );

    yield* putInFront(page);
    yield* live.show({ doing: "open", at: null });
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
        why: whyNotOpened(error, url.href, whyRefused(url)),
      }),
    }).pipe(Effect.tapError(() => Effect.promise(() => page.close())));
    yield* settled(others);
    const isIn = (yield* letIn(page, others)) || status < 400;
    const opened = [...pages.values()].find((open) => open.page === page);

    return opened === undefined
      ? ({ type: "unseen", why: `${url.href} closed itself.` } satisfies Outcome)
      : yield* seen(opened, isIn ? undefined : `The site answered with status ${status}.`);
  });

  const act = Effect.fnUntraced(function* (
    { page: id, steps }: Act,
    progress: { stepsTaken: number },
  ) {
    const on = pages.get(id);

    if (on === undefined) {
      return { type: "not-open" } satisfies Outcome;
    }
    usedNow(on);
    yield* putInFront(on.page);
    yield* live.show({ address: on.page.url() });
    const others = allBut(on);
    let notDone: string | undefined;

    for (const step of steps) {
      const at = live.isWatched()
        ? yield* Effect.promise(() => spotOf(on.page, step).catch(() => null))
        : null;

      yield* live.show({ doing: step.do, at });
      if (at !== null) {
        yield* Effect.sleep(pauseToFollow);
      }
      waiting.clear();
      notDone = yield* Effect.promise(() =>
        take(on.page, step).then(
          () => {
            progress.stepsTaken++;

            return undefined;
          },
          (error: unknown) => `The steps stopped at ${JSON.stringify(step)}: ${firstLine(error)}`,
        ),
      ).pipe(Effect.uninterruptible);
      if (notDone !== undefined) {
        break;
      }
      yield* settled(others);
    }
    const now = inFront();

    return now === undefined ? ({ type: "not-open" } satisfies Outcome) : yield* seen(now, notDone);
  });

  const openNow = () =>
    [...pages.values()].map(({ id, page, title }) => ({ id, address: page.url(), title }));
  const answered = (
    outcome: Effect.Effect<Outcome>,
    progress = { stepsTaken: 0 },
  ): Effect.Effect<Answer> =>
    who
      .unlessTaken(
        outcome.pipe(
          Effect.tap(closeUnused),
          Effect.tap((seen) =>
            live.show({
              ...(seen.type === "seen" ? { address: seen.address } : {}),
              doing: null,
              at: null,
            }),
          ),
        ),
        Effect.sync((): Outcome => ({ type: "taken", stepsTaken: progress.stepsTaken })),
      )
      .pipe(Effect.map((seen) => ({ seen, open: openNow(), watchable: live.watchable })));

  const use = (message: Typing | { readonly type: "back" }) => {
    const now = inFront();

    return now === undefined
      ? Effect.void
      : Effect.tryPromise(async () => {
          switch (message.type) {
            case "focus":
              return fields.focus(message.field);
            case "write":
              return fields.write(now.page, message.field, message.text);
            case "key":
              return pressKey(now.page, message.key);
            case "back":
              return goToPageBefore(now.page);
          }
        }).pipe(Effect.catch(() => Effect.logWarning("Something they did didn't reach the page")));
  };
  const shapeTo = (size: PageSize) =>
    screen === undefined
      ? Effect.void
      : Effect.tryPromise(() =>
          screen.shapeTo(
            size,
            [...pages.values()].map(({ page }) => page),
          ),
        ).pipe(
          Effect.catch(({ cause }) =>
            Effect.logWarning(`The page couldn't be made to fit: ${firstLine(cause)}`),
          ),
        );
  const hasPageBefore = async (page: Playwright.Page) =>
    pages.size > 1 || (await screen?.canGoBack(page)) === true;
  const goToPageBefore = async (page: Playwright.Page) => {
    if ((await screen?.canGoBack(page)) === true) {
      await page.goBack({ waitUntil: "commit" });
    } else if (pages.size > 1) {
      await page.close();
    }
  };
  const showWhatTheyUse = Effect.suspend(() => {
    const now = who.isTaken() && live.isWatched() ? inFront() : undefined;

    return now === undefined
      ? live.showFields([])
      : Effect.tryPromise(() =>
          Promise.all([fields.on(now.page, screen?.density() ?? 1), hasPageBefore(now.page)]),
        ).pipe(
          Effect.flatMap(([found, canGoBack]) =>
            Effect.andThen(
              live.showFields(found),
              live.show({ address: now.page.url(), canGoBack }),
            ),
          ),
          Effect.ignore,
        );
  });

  return {
    showWhatTheyUse,
    open: (ask: Open) => answered(open(ask).pipe(Effect.catch(Effect.succeed))),
    act: (ask: Act) => {
      const progress = { stepsTaken: 0 };

      return answered(act(ask, progress), progress);
    },
    takeOver: (size: PageSize) =>
      who.takeOver(
        Effect.andThen(shapeTo(size), live.show({ doing: null, at: null, taken: true })),
      ),
    handBack: who.handBack(
      typing.withPermit(
        Effect.gen(function* () {
          yield* live.letGo;
          yield* live.show({ taken: false });
          if (screen !== undefined) {
            yield* Effect.tryPromise(() =>
              screen.asUsual([...pages.values()].map(({ page }) => page)),
            ).pipe(Effect.orDie);
          }

          const now = inFront();

          if (now !== undefined) {
            now.title = yield* Effect.promise(() => now.page.title().catch(() => ""));
          }

          return { page: openNow().at(-1) ?? null } satisfies HandedBack;
        }),
      ),
    ),
    tell: (watcher: string, messages: ReadonlyArray<ToBrowser>) =>
      typing.withPermit(
        Effect.forEach(
          messages,
          (message) => {
            if (isViewing(message)) {
              return live.tell(watcher, message);
            }
            if (!who.isTaken()) {
              return Effect.void;
            }
            if (isPointing(message)) {
              return live.tell(watcher, message);
            }

            return message.type === "resize" ? shapeTo(message.size) : use(message);
          },
          { discard: true },
        ),
      ),
  };
};

const orStopped = Effect.catchDefect((defect) =>
  Effect.fail(new Stopped({ message: Cause.pretty(Cause.die(defect)) })),
);

const Handlers = BrowserRpcs.toLayer(
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const running = yield* Deferred.make<
      Awaited<ReturnType<typeof start>> & Pick<LiveView, "watch">
    >();
    const browser = Deferred.await(running);

    return {
      start: (first) =>
        giveWay.pipe(
          Effect.andThen(liveView(first.type === "own" ? first.launch : {})),
          Effect.flatMap((live) =>
            Effect.flatMap(control, (who) =>
              Effect.promise(async () => ({
                ...(await start(first, live, who)),
                watch: live.watch,
              })),
            ),
          ),
          Effect.tap(({ showWhatTheyUse }) =>
            Effect.forkScoped(Effect.repeat(showWhatTheyUse, Schedule.spaced(betweenShowing))),
          ),
          Scope.provide(scope),
          Effect.flatMap((started) => Deferred.succeed(running, started)),
          Effect.asVoid,
          orStopped,
        ),
      open: (ask) =>
        browser.pipe(
          Effect.flatMap(({ open }) => open(ask)),
          orStopped,
        ),
      act: (ask) =>
        browser.pipe(
          Effect.flatMap(({ act }) => act(ask)),
          orStopped,
        ),
      watch: ({ watcher }) => Stream.unwrap(Effect.map(browser, ({ watch }) => watch(watcher))),
      tell: ({ watcher, messages }) =>
        Effect.flatMap(browser, ({ tell }) => tell(watcher, messages)),
      takeOver: ({ size }) => Effect.flatMap(browser, ({ takeOver }) => takeOver(size)),
      handBack: () =>
        browser.pipe(
          Effect.flatMap(({ handBack }) => handBack),
          orStopped,
        ),
    };
  }),
);

const endWithInput = Effect.sync(() => {
  process.stdin.once("end", () => process.kill(process.pid, "SIGKILL"));
});

const answerInput = RpcServer.layer(BrowserRpcs).pipe(
  Layer.provide(Handlers),
  Layer.provide(RpcServer.layerProtocolStdio),
  Layer.provide(RpcSerialization.layerSchemaBinary()),
  Layer.launch,
);

export const answer = Effect.andThen(endWithInput, answerInput);
