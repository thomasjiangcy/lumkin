import {
  type Cause,
  Clock,
  Context,
  Data,
  Duration,
  Effect,
  Equal,
  FiberMap,
  Layer,
  Option,
  RcMap,
  Result,
  Schema,
  type Stream,
} from "effect";

import { type PageSize, type ToBrowser, Viewing } from "@lumkin/api/live.ts";
import type { Stopped } from "#programs.ts";
import { threadChanged } from "#thread/events.ts";
import { Updates } from "#updates.ts";
import { HeldBack, SiteLimits } from "./limits.ts";
import {
  type BrowserProvider,
  BrowserProviders,
  CantBrowse,
  type OpenBrowser,
} from "./providers.ts";
import type { Answer, HandedBack, Open, OpenPage, Seen, Shown } from "./rpcs.ts";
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

export type Watchable = {
  readonly address: string;
  readonly taken: boolean;
  readonly watch: (watcher: string) => Stream.Stream<Shown, Stopped>;
};

const longestAsk = Duration.seconds(90);
const longestUnused = Duration.minutes(30);
const isViewing = Schema.is(Viewing);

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

const notTheirs = (on: string) =>
  new CantBrowse({
    why: `This page is open ${on}, where they can't use it. They can only take over a browser on a machine of their own. Tell them what's needed and give them the page's address instead.`,
  });

const taken = (stepsTaken: number) =>
  new CantBrowse({
    why: [
      "They've taken over the browser, so you can't see it or use it until they hand it back. You'll be told when they do, so don't wait or try again before that.",
      ...(stepsTaken === 0 ? [] : [`Steps finished before that: ${stepsTaken}.`]),
    ].join(" "),
  });

const make = Effect.gen(function* () {
  const providers = yield* BrowserProviders;
  const limits = yield* SiteLimits;
  const scope = yield* Effect.scope;
  const pages = new Map<
    string,
    { readonly where: OpenIn; readonly in: Running; readonly address: string }
  >();

  const updates = yield* Updates;
  const watchable = new Map<
    string,
    {
      readonly browser: Browser;
      readonly in: Running;
      readonly where: OpenIn;
      readonly address: string;
      readonly taken: boolean;
    }
  >();
  const keptOpen = yield* FiberMap.make<string>();
  const usedAt = new Map<string, number>();
  const changed = (threadId: string) =>
    Effect.provideService(threadChanged(threadId), Updates, updates);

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

            yield* Effect.addFinalizer(() =>
              Effect.suspend(() => {
                if (watchable.get(where.threadId)?.browser.watch !== browser.watch) {
                  return Effect.void;
                }
                watchable.delete(where.threadId);

                return changed(where.threadId);
              }),
            );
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
  const whenRefused =
    providers.whenRefused === undefined ? undefined : yield* run(providers.whenRefused);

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
          Effect.tap(({ open, seen, watchable: canWatch }) =>
            Effect.suspend(() => {
              browser.mine.forEach((id) => pages.delete(id));
              browser.mine.clear();
              for (const { id, address } of open) {
                browser.mine.add(id);
                pages.set(id, { where, in: running, address });
              }
              const { threadId } = where;
              const isNew = watchable.get(threadId)?.browser.watch !== browser.watch;

              if (!canWatch || seen.type !== "seen") {
                return Effect.void;
              }
              watchable.set(threadId, {
                browser,
                in: running,
                where,
                address: seen.address,
                taken: false,
              });

              return isNew ? changed(threadId) : Effect.void;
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
      case "taken":
        return yield* taken(seen.stepsTaken);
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

  const nowUsed = (threadId: string) =>
    Effect.map(Clock.currentTimeMillis, (now) => usedAt.set(threadId, now));
  const untilUnused = (threadId: string) =>
    Effect.map(
      Clock.currentTimeMillis,
      (now) => (usedAt.get(threadId) ?? 0) + Duration.toMillis(longestUnused) - now,
    ).pipe(
      Effect.tap((left) => (left > 0 ? Effect.sleep(left) : Effect.void)),
      Effect.repeat({ until: (left) => left <= 0 }),
    );
  const watched = <A>(
    threadId: string,
    ask: (browser: Browser) => Effect.Effect<A, Stopped>,
  ): Effect.Effect<A | null> =>
    Effect.suspend(() => {
      const found = watchable.get(threadId);

      return found === undefined
        ? Effect.succeed(null)
        : ask(found.browser).pipe(
            Effect.catch(({ message }) =>
              Effect.logWarning(`The browser stopped: ${message}`).pipe(
                Effect.andThen(FiberMap.remove(keptOpen, threadId)),
                Effect.andThen(RcMap.invalidate(found.in.browsers, found.where)),
                Effect.as(null),
              ),
            ),
          );
    });
  const keepOpen = Effect.fnUntraced(function* (threadId: string) {
    const found = watchable.get(threadId);

    if (found === undefined) {
      return;
    }
    const { where } = found;
    const { browsers } = found.in;

    yield* RcMap.get(browsers, where).pipe(
      Effect.flatMap(({ gone }) => Effect.raceFirst(untilUnused(threadId), gone)),
      Effect.scoped,
      Effect.andThen(
        Effect.suspend(() =>
          watchable.get(threadId)?.taken === true ? RcMap.invalidate(browsers, where) : Effect.void,
        ),
      ),
      Effect.ignore,
      (keeping) => FiberMap.run(keptOpen, threadId, keeping, { onlyIfMissing: true }),
    );
  });
  const nowTaken = (threadId: string, taken: boolean) =>
    Effect.suspend(() => {
      const found = watchable.get(threadId);

      if (found === undefined) {
        return Effect.void;
      }
      watchable.set(threadId, { ...found, taken });

      return changed(threadId);
    });

  return {
    watchable: (threadId: string) =>
      Effect.sync(() =>
        Option.map(
          Option.fromUndefinedOr(watchable.get(threadId)),
          ({ address, taken, browser: { watch } }) => ({ address, taken, watch }),
        ),
      ),
    tell: Effect.fnUntraced(function* (
      threadId: string,
      watcher: string,
      messages: ReadonlyArray<ToBrowser>,
    ) {
      if (messages.length === 0) {
        return;
      }
      if (!messages.every((message) => isViewing(message))) {
        yield* nowUsed(threadId);
      }
      yield* watched(threadId, ({ tell }) => tell(watcher, messages));
    }),
    takeOver: Effect.fnUntraced(function* (threadId: string, size: PageSize) {
      yield* nowUsed(threadId);
      yield* keepOpen(threadId);
      yield* watched(threadId, ({ takeOver }) => takeOver(size));
      yield* nowTaken(threadId, true);
    }),
    handBack: Effect.fnUntraced(function* (threadId: string) {
      const place = watchable.get(threadId)?.in.limitedAs;
      const back = yield* watched(threadId, ({ handBack }) => handBack());

      if (back !== null) {
        if (place !== undefined && back.page !== null && URL.canParse(back.page.address)) {
          yield* limits.letIn(place, back.page.address);
        }
        yield* FiberMap.remove(keptOpen, threadId);
        yield* nowTaken(threadId, false);
      }

      return back;
    }),
    offer: Effect.fnUntraced(function* (where: OpenIn, page: string) {
      const found = pages.get(page);

      if (found === undefined || !Equal.equals(found.where, where)) {
        return yield* notOpen();
      }
      const { threadId } = where;
      const seen = yield* asked(found.in, where, ({ act }) => act({ page, steps: [] }));

      if (watchable.get(threadId)?.in !== found.in) {
        return yield* notTheirs(seen.on);
      }
      yield* nowUsed(threadId);
      yield* keepOpen(threadId);

      return seen.address;
    }),
    open: Effect.fnUntraced(function* (where: OpenIn, page: Open, anyway: string | undefined) {
      const first = yield* Effect.result(openOn(yield* browserFor(where), where, page, anyway));
      const wasRefused = Result.isSuccess(first)
        ? first.success.refused
        : first.failure._tag === "HeldBack" && first.failure.why === "refused";

      if (!wasRefused || whenRefused === undefined) {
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
    readonly watchable: (threadId: string) => Effect.Effect<Option.Option<Watchable>>;
    readonly tell: (
      threadId: string,
      watcher: string,
      messages: ReadonlyArray<ToBrowser>,
    ) => Effect.Effect<void>;
    readonly takeOver: (threadId: string, size: PageSize) => Effect.Effect<void>;
    readonly handBack: (threadId: string) => Effect.Effect<HandedBack | null>;
    readonly offer: (where: OpenIn, page: string) => Effect.Effect<string, CantBrowse>;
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
