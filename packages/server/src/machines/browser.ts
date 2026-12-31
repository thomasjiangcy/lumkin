import { Context, Duration, Effect, Stream } from "effect";
import type { RpcClientError } from "effect/rpc";

import type { PageSize, ToBrowser } from "@lumkin/api/live.ts";
import { type BrowserProvider, CantBrowse } from "#browser/providers.ts";
import { whyStopped } from "#browser/stopped.ts";
import { Control } from "#control/control.ts";
import { Member } from "#member/member.ts";
import { Stopped } from "#programs.ts";
import { lumkinBase } from "#snapshots/image.ts";
import { openSandbox } from "./choosing.ts";
import { Online } from "./online.ts";

const longestStarting = Duration.seconds(30);

export const machineBrowser = Effect.gen(function* () {
  const services = Context.pick(
    Online,
    Control,
    Member,
  )(yield* Effect.context<Online | Control | Member>());

  const start = Effect.fnUntraced(
    function* () {
      const { calls, sandbox, machine, ended } = yield* openSandbox(lumkinBase);
      const unlessGone = <A>(answer: Effect.Effect<A, Stopped | RpcClientError.RpcClientError>) =>
        answer.pipe(
          Effect.catchTag("RpcClientError", ({ message }) => Effect.fail(new Stopped({ message }))),
          Effect.raceFirst(
            Effect.andThen(
              ended,
              Effect.fail(new Stopped({ message: `${machine.name} went away.` })),
            ),
          ),
        );
      const browser = {
        open: (page: Parameters<typeof calls.openPage>[0]["page"]) =>
          unlessGone(calls.openPage({ sandbox, page })),
        act: (steps: Parameters<typeof calls.actOnPage>[0]["steps"]) =>
          unlessGone(calls.actOnPage({ sandbox, steps })),
        watch: (watcher: string) =>
          calls.watchBrowser({ sandbox, watcher }).pipe(
            Stream.catchTag("RpcClientError", ({ message }) =>
              Stream.fail(new Stopped({ message })),
            ),
            Stream.interruptWhen(ended),
          ),
        tell: (watcher: string, messages: ReadonlyArray<ToBrowser>) =>
          unlessGone(calls.tellBrowser({ sandbox, watcher, messages })),
        takeOver: (size: PageSize) => unlessGone(calls.takeOverBrowser({ sandbox, size })),
        handBack: () => unlessGone(calls.handBackBrowser({ sandbox })),
      };

      yield* browser.act({ page: "", steps: [] }).pipe(Effect.timeout(longestStarting));

      return { ...browser, where: `on ${machine.name}`, gone: ended };
    },
    Effect.catchTags({
      NoMachine: ({ passedOver }) =>
        Effect.andThen(
          passedOver.length === 0
            ? Effect.void
            : Effect.logInfo("No machine could open a browser").pipe(
                Effect.annotateLogs({ passedOver: JSON.stringify(passedOver) }),
              ),
          Effect.fail(new CantBrowse({ why: "None of their machines can open a browser now." })),
        ),
      Stopped: (stopped) =>
        Effect.andThen(
          Effect.logWarning(`A machine's browser didn't start: ${stopped.message}`),
          Effect.fail(new CantBrowse({ why: whyStopped(stopped) })),
        ),
      TimeoutError: () =>
        Effect.andThen(
          Effect.logWarning("A machine's browser took too long to start"),
          Effect.fail(new CantBrowse({ why: "The browser took too long to start." })),
        ),
    }),
    Effect.provide(services),
  );

  return { limitedAs: "home", staysOpen: Duration.minutes(5), start } satisfies BrowserProvider;
});
