import { type Cause, Context, Data, Duration, Effect, Equal, Layer, RcMap, Result } from "effect";

import type { Stopped } from "#programs.ts";
import { HeldBack, SiteLimits } from "./limits.ts";
import {
  type BrowserProvider,
  BrowserProviders,
  CantBrowse,
  type OpenBrowser,
} from "./providers.ts";
import type { Answer, Open, OpenPage, Seen } from "./rpcs.ts";
import type { Browser } from "./running.ts";
import type { Step } from "./steps.ts";
import { whyStopped } from "./stopped.ts";

export class OpenIn extends Data.Class<{
  readonly threadId: string;
  readonly memberId: string;
}> {}

export type SeenIn = Seen & {
  readonly on: string;
  readonly notElsewhere?: string;
  readonly open: ReadonlyArray<OpenPage>;
};

const longestAsk = Duration.seconds(90);

const whyNot = (error: CantBrowse | Stopped | Cause.TimeoutError) => {
  switch (error._tag) {
    case "CantBrowse":
      return error.why;
    case "Stopped":
      return whyStopped(error);
    case "TimeoutError":
      return "The browser was busy for too long, so it was closed with every page in it.";
  }
};

const notOpen = () =>
  new CantBrowse({
    why: "That page isn't open any more. Open it again with browser__open, and look at it before you go on.",
  });

const make = Effect.gen(function* () {
  const providers = yield* BrowserProviders;
  const limits = yield* SiteLimits;
  const scope = yield* Effect.scope;
  const pages = new Map<
    string,
    { readonly where: OpenIn; readonly in: Running; readonly address: string }
  >();

  const run = Effect.fnUntraced(function* (provider: BrowserProvider) {
    const browsers: RcMap.RcMap<OpenIn, OpenBrowser & { readonly mine: Set<string> }, CantBrowse> =
      yield* RcMap.make({
        lookup: (where: OpenIn) =>
          Effect.gen(function* () {
            const mine = yield* Effect.acquireRelease(
              Effect.sync(() => new Set<string>()),
              (ids) => Effect.sync(() => ids.forEach((id) => pages.delete(id))),
            );
            const browser = yield* provider.start(where.memberId);

            yield* browser.gone.pipe(
              Effect.andThen(Effect.forkIn(RcMap.invalidate(browsers, where), scope)),
              Effect.forkScoped,
            );

            return { ...browser, mine };
          }),
        idleTimeToLive: provider.staysOpen,
      });

    return { limitedAs: provider.limitedAs, browsers };
  });
  type Running = Effect.Success<ReturnType<typeof run>>;

  const preferred = yield* Effect.forEach(providers.preferred, run);
  const fallback = yield* run(providers.fallback);
  const spare = providers.whenRefused;
  const whenRefused =
    spare === undefined ? undefined : { ...(yield* run(spare)), isConnected: spare.isConnected };

  const asked = Effect.fnUntraced(function* (
    running: Running,
    where: OpenIn,
    ask: (browser: Browser) => Effect.Effect<Answer, Stopped>,
  ) {
    const { browsers } = running;
    const { seen, open, on } = yield* RcMap.get(browsers, where).pipe(
      Effect.flatMap((browser) =>
        ask(browser).pipe(
          Effect.timeout(longestAsk),
          Effect.tap(({ open }) =>
            Effect.sync(() => {
              browser.mine.forEach((id) => pages.delete(id));
              browser.mine.clear();
              for (const { id, address } of open) {
                browser.mine.add(id);
                pages.set(id, { where, in: running, address });
              }
            }),
          ),
          Effect.map((answer) => ({ ...answer, on: browser.where })),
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
        if (seen.missing.length > 0) {
          yield* Effect.logWarning("Some of a page's files didn't load").pipe(
            Effect.annotateLogs({ on, missing: JSON.stringify(seen.missing) }),
          );
        }

        return { ...seen, on, open } satisfies SeenIn;
      case "unseen":
        return yield* new CantBrowse({ why: seen.why });
      case "not-open":
        return yield* notOpen();
    }
  });

  const start = ({ browsers }: Running, where: OpenIn) =>
    RcMap.get(browsers, where).pipe(
      Effect.scoped,
      Effect.onError(() => RcMap.invalidate(browsers, where)),
    );

  const browserFor = Effect.fnUntraced(function* (where: OpenIn) {
    for (const each of preferred) {
      if (yield* Effect.isSuccess(start(each, where))) {
        return each;
      }
    }

    return fallback;
  });

  const openOn = (running: Running, where: OpenIn, page: Open, anyway: string | undefined) => {
    const opening = asked(running, where, ({ open }) => open(page));

    return running.limitedAs === undefined
      ? opening
      : limits.opening(running.limitedAs, page.address, anyway, start(running, where), opening);
  };

  return {
    open: Effect.fnUntraced(function* (where: OpenIn, page: Open, anyway: string | undefined) {
      const first = yield* Effect.result(openOn(yield* browserFor(where), where, page, anyway));
      const wasRefused = Result.isSuccess(first)
        ? first.success.refused
        : first.failure._tag === "HeldBack" && first.failure.why === "refused";

      if (!wasRefused || whenRefused === undefined || !(yield* whenRefused.isConnected)) {
        return yield* Effect.fromResult(first);
      }

      return yield* openOn(whenRefused, where, page, undefined).pipe(
        Effect.catch((error) => {
          const notElsewhere =
            error._tag === "HeldBack" ? "It refused Kernel too in the last day." : error.why;

          return Effect.fromResult(first).pipe(
            Effect.map((seen) => ({ ...seen, notElsewhere })),
            Effect.catchTag(
              "HeldBack",
              ({ why, site, place, triedAnyway }) =>
                new HeldBack({ why, site, place, triedAnyway, notElsewhere }),
            ),
          );
        }),
      );
    }),
    act: Effect.fnUntraced(function* (where: OpenIn, page: string, steps: ReadonlyArray<Step>) {
      const found = pages.get(page);

      if (found === undefined || !Equal.equals(found.where, where)) {
        return yield* notOpen();
      }
      const { limitedAs } = found.in;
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
    readonly open: (
      where: OpenIn,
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
