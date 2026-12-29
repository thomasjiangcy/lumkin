import { type Cause, Context, Data, Duration, Effect, Layer, RcMap } from "effect";

import { startProgram, Stopped } from "#programs.ts";
import { runtime } from "#unpacked.ts";
import { Chrome, type NoChrome } from "./chrome.ts";
import type { Answer, Ask, Seen, Start } from "./program.ts";
import type { Step } from "./steps.ts";

export class CantBrowse extends Data.TaggedError("CantBrowse")<{ readonly why: string }> {}

export class OpenIn extends Data.Class<{
  readonly threadId: string;
  readonly memberId: string;
}> {}

const mostOpen = 2;
const staysOpen = Duration.minutes(5);
const longestAsk = Duration.seconds(90);

const whyNot = (error: NoChrome | Stopped | Cause.TimeoutError | Cause.ExceededCapacityError) => {
  switch (error._tag) {
    case "NoChrome":
      return error.why;
    case "Stopped":
      return error.signal === "SIGKILL"
        ? "The page used too much memory, so it was closed."
        : "The browser couldn't start, or it stopped.";
    case "TimeoutError":
      return "The page was busy for too long, so it was closed.";
    case "ExceededCapacityError":
      return "The browser is in use in other threads. Try again in a few minutes.";
  }
};

const make = Effect.fnUntraced(function* (alsoReach: ReadonlyArray<string>) {
  const chrome = yield* Chrome;
  const installedIn = yield* runtime;
  const browsers = yield* RcMap.make({
    lookup: ({ memberId }: OpenIn) =>
      Effect.gen(function* () {
        return yield* startProgram<Start, Ask, Answer>("browser", {
          runtime: installedIn,
          executable: yield* chrome.ready(memberId),
          folder: yield* chrome.newFolder,
          alsoReach,
        });
      }),
    idleTimeToLive: staysOpen,
    capacity: mostOpen,
  });

  const asked = Effect.fnUntraced(function* (where: OpenIn, what: Ask) {
    const answer = yield* RcMap.get(browsers, where).pipe(
      Effect.flatMap(({ ask }) => ask(what).pipe(Effect.timeout(longestAsk))),
      Effect.scoped,
      Effect.onError(() => RcMap.invalidate(browsers, where)),
      Effect.tapErrorTag("Stopped", ({ message }) =>
        Effect.logWarning(`The browser stopped: ${message}`),
      ),
      Effect.mapError((error) => new CantBrowse({ why: whyNot(error) })),
    );

    return answer.type === "seen"
      ? answer
      : yield* new CantBrowse({
          why: answer.type === "unseen" ? answer.why : "The browser answered out of turn.",
        });
  });

  return {
    open: (where: OpenIn, page: Omit<Extract<Ask, { do: "open" }>, "do">) =>
      asked(where, { do: "open", ...page }),
    act: Effect.fnUntraced(function* (where: OpenIn, steps: ReadonlyArray<Step>) {
      return (yield* RcMap.has(browsers, where))
        ? yield* asked(where, { do: "act", steps })
        : yield* new CantBrowse({
            why: "The page isn't open any more. Open it again with browser__open, and look at it before you go on.",
          });
    }),
  };
});

export class BrowserPages extends Context.Service<
  BrowserPages,
  {
    readonly open: (
      where: OpenIn,
      page: { readonly address: string; readonly timeZone: string; readonly locale: string },
    ) => Effect.Effect<Seen, CantBrowse>;
    readonly act: (where: OpenIn, steps: ReadonlyArray<Step>) => Effect.Effect<Seen, CantBrowse>;
  }
>()("lumkin/browser/BrowserPages") {
  static readonly layer = Layer.effect(BrowserPages, make([]));

  static readonly layerAlsoReaching = (hosts: ReadonlyArray<string>) =>
    Layer.effect(BrowserPages, make(hosts));
}
