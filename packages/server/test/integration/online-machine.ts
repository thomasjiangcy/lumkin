import { Effect, Exit, Queue, Ref, Scope, Stream } from "effect";

import type { Browser } from "#browser/running.ts";
import type { Environment } from "#environment/environment.ts";
import { answersFor } from "#environment/rpcs.ts";
import { answerWith, MachineRpcs, sandboxAnswers } from "#machines/calls.ts";
import { newKey } from "#machines/keys.ts";
import { allMachines } from "#machines/machines.ts";
import { Stopped } from "#programs.ts";
import { type Asked, keeping } from "#sandbox/keeping.ts";
import type { SandboxRefused } from "#sandbox/sandboxes.ts";
import type { Setup } from "#sandbox/setup.ts";
import { greet, newJoinCode, passing } from "./machine-server.ts";
import { imageOf, ready, setupWith } from "./sandbox-setup.ts";

const gigabyte = 1000 ** 3;

const noBrowser: Browser = {
  open: () => Effect.never,
  act: () => Effect.never,
  watch: () => Stream.never,
  tell: () => Effect.void,
  takeOver: () => Effect.void,
  handBack: () => Effect.succeed(null),
};

export const machine = Effect.fnUntraced(function* (
  name: string,
  about: {
    readonly setup?: Setup;
    readonly room?: number;
    readonly load?: number;
    readonly free?: number;
    readonly browser?: Browser;
    readonly workspace?: typeof Environment.Service;
    readonly opens?: Effect.Effect<void, SandboxRefused>;
  } = {},
) {
  const {
    setup = setupWith([imageOf(ready)]),
    room = 1,
    load = 0,
    free = 8,
    browser = noBrowser,
    workspace,
    opens,
  } = about;
  const heard = yield* Queue.unbounded<"asked" | "deleted">();
  const wanted: Array<string> = [];
  const there = new Set<string>();
  const open = ({ id, snapshot }: Asked) =>
    Effect.acquireRelease(
      Effect.andThen(
        Effect.sync(() => {
          wanted.push(snapshot);
          there.add(id);
        }),
        Queue.offer(heard, "asked"),
      ),
      () =>
        Effect.andThen(
          Effect.sync(() => there.delete(id)),
          Queue.offer(heard, "deleted"),
        ),
    ).pipe(Effect.andThen(opens ?? Effect.void));
  const key = newKey();
  const { code } = yield* newJoinCode;
  const scope = yield* Effect.scope;

  const start = Effect.map(Scope.provide(keeping(open), scope), (kept) => ({ open, ...kept }));
  const sandboxes = yield* Ref.make(yield* start);
  const connect = Effect.fnUntraced(function* (about: Parameters<typeof greet>[1]) {
    const connection = yield* Scope.fork(scope);
    const { calls } = yield* greet(key, about).pipe(Scope.provide(connection));

    yield* answerWith(
      calls,
      MachineRpcs.toLayer({
        leave: () => Effect.void,
        openPage: ({ page }) => browser.open(page),
        actOnPage: ({ steps }) => browser.act(steps),
        watchBrowser: ({ watcher }) => browser.watch(watcher),
        tellBrowser: ({ watcher, messages }) => browser.tell(watcher, messages),
        takeOverBrowser: ({ size }) => browser.takeOver(size),
        handBackBrowser: () => browser.handBack(),
        ...answersFor((sandbox) =>
          workspace === undefined || !there.has(sandbox)
            ? Effect.fail(new Stopped({ message: "That sandbox is gone." }))
            : Effect.succeed(workspace),
        ),
        setup: () => Stream.concat(Stream.succeed(setup), Stream.never),
        resources: () =>
          Effect.succeed({
            room,
            load,
            processors: 4,
            memory: { free: free * gigabyte, total: 16 * gigabyte },
            disk: { free: 100 * gigabyte },
          }),
        ...sandboxAnswers(yield* Ref.get(sandboxes)),
      }),
    ).pipe(Effect.forkIn(connection));
    yield* Effect.repeat(Effect.andThen(passing, allMachines()), {
      until: (all) => all.some((each) => each.name === name && each.online && each.runs.length > 0),
    });

    return connection;
  });
  const connection = yield* Ref.make(yield* connect({ join: { code, hostName: name } }));

  return {
    heard: Queue.take(heard),
    asks: Queue.size(heard),
    wanted,
    leave: Effect.flatMap(Ref.get(connection), (open) => Scope.close(open, Exit.void)),
    comeBack: Effect.flatMap(connect({}), (next) => Ref.set(connection, next)),
    restart: Effect.flatMap(start, (next) => Ref.set(sandboxes, next)),
  };
});
