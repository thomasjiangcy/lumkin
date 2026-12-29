import { type Cause, Context, Data, Duration, Effect, Equal, Layer, RcMap } from "effect";

import { lumkin, type Stopped } from "#programs.ts";
import { type HeldBack, makeLimits } from "./limits.ts";
import { type BrowserProvider, BrowserProviders, CantBrowse } from "./providers.ts";
import type { Answer, Open, OpenPage, Seen } from "./rpcs.ts";
import { startBrowser } from "./running.ts";
import type { Step } from "./steps.ts";

export class OpenIn extends Data.Class<{
  readonly threadId: string;
  readonly memberId: string;
}> {}

export type SeenIn = Seen & {
  readonly browser: string;
  readonly open: ReadonlyArray<OpenPage>;
};

const longestAsk = Duration.seconds(90);

const whyNot = (error: CantBrowse | Stopped | Cause.TimeoutError | Cause.ExceededCapacityError) => {
  switch (error._tag) {
    case "CantBrowse":
      return error.why;
    case "Stopped":
      return error.signal === "SIGKILL"
        ? "The browser used too much memory, so it was closed with every page in it."
        : "The browser couldn't start, or it stopped.";
    case "TimeoutError":
      return "The browser was busy for too long, so it was closed with every page in it.";
    case "ExceededCapacityError":
      return "The browser is in use in other threads. Try again in a few minutes.";
  }
};

const notOpen = () =>
  new CantBrowse({
    why: "That page isn't open any more. Open it again with browser__open, and look at it before you go on.",
  });

const make = Effect.gen(function* () {
  const providers = yield* BrowserProviders;
  const limits = yield* makeLimits;
  const pages = new Map<
    string,
    { readonly where: OpenIn; readonly in: Running; readonly address: string }
  >();

  const run = Effect.fnUntraced(function* (provider: BrowserProvider) {
    const browsers = yield* RcMap.make({
      lookup: ({ memberId }: OpenIn) =>
        Effect.gen(function* () {
          const mine = yield* Effect.acquireRelease(
            Effect.sync(() => new Set<string>()),
            (ids) => Effect.sync(() => ids.forEach((id) => pages.delete(id))),
          );

          return {
            ...(yield* startBrowser(lumkin("browser"), yield* provider.start(memberId))),
            mine,
          };
        }),
      idleTimeToLive: provider.staysOpen,
      capacity: provider.mostOpen,
    });

    return { provider, browsers };
  });
  type Running = Effect.Success<ReturnType<typeof run>>;
  type Browser = Effect.Success<ReturnType<typeof startBrowser>>;

  const [first, ...others] = providers;
  const local = yield* run(first);
  const running = [local, ...(yield* Effect.forEach(others, run))];

  const asked = Effect.fnUntraced(function* (
    browser: Running,
    where: OpenIn,
    ask: (browser: Browser) => Effect.Effect<Answer, Stopped>,
  ) {
    const { browsers, provider } = browser;
    const { seen, open } = yield* RcMap.get(browsers, where).pipe(
      Effect.flatMap(({ mine, ...running }) =>
        ask(running).pipe(
          Effect.timeout(longestAsk),
          Effect.tap(({ open }) =>
            Effect.sync(() => {
              mine.forEach((id) => pages.delete(id));
              mine.clear();
              for (const { id, address } of open) {
                mine.add(id);
                pages.set(id, { where, in: browser, address });
              }
            }),
          ),
        ),
      ),
      Effect.scoped,
      Effect.onError(() => RcMap.invalidate(browsers, where)),
      Effect.tapErrorTag("Stopped", ({ message }) =>
        Effect.logWarning(`The browser stopped: ${message}`),
      ),
      Effect.mapError((error) => new CantBrowse({ why: whyNot(error) })),
    );

    switch (seen.type) {
      case "seen":
        return { ...seen, browser: provider.name, open } satisfies SeenIn;
      case "unseen":
        return yield* new CantBrowse({ why: seen.why });
      case "not-open":
        return yield* notOpen();
    }
  });

  return {
    browsers: providers,
    open: (where: OpenIn, name: string | undefined, page: Open, anyway: string | undefined) => {
      const browser = running.find(({ provider }) => provider.name === name) ?? local;
      const { limitedAs } = browser.provider;
      const opening = asked(browser, where, ({ open }) => open(page));

      return limitedAs === undefined
        ? opening
        : limits.opening(limitedAs, page.address, anyway, opening);
    },
    act: Effect.fnUntraced(function* (where: OpenIn, page: string, steps: ReadonlyArray<Step>) {
      const found = pages.get(page);

      if (found === undefined || !Equal.equals(found.where, where)) {
        return yield* notOpen();
      }
      const { limitedAs } = found.in.provider;
      const acting = asked(found.in, where, ({ act }) => act({ page, steps }));

      return yield* limitedAs === undefined || steps.length === 0
        ? acting
        : limits.acting(limitedAs, found.address, acting);
    }),
  };
});

export class BrowserPages extends Context.Service<
  BrowserPages,
  {
    readonly browsers: readonly [
      Pick<BrowserProvider, "name" | "about" | "limitedAs">,
      ...ReadonlyArray<Pick<BrowserProvider, "name" | "about" | "limitedAs">>,
    ];
    readonly open: (
      where: OpenIn,
      browser: string | undefined,
      page: Open,
      anyway: string | undefined,
    ) => Effect.Effect<SeenIn, CantBrowse | HeldBack>;
    readonly act: (
      where: OpenIn,
      page: string,
      steps: ReadonlyArray<Step>,
    ) => Effect.Effect<SeenIn, CantBrowse | HeldBack>;
  }
>()("lumkin/browser/BrowserPages") {
  static readonly layer = Layer.effect(BrowserPages, make);
}
