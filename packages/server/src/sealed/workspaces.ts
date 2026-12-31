import { existsSync } from "node:fs";
import { chmod, mkdir, readdir, realpath, rm } from "node:fs/promises";
import { join, relative, resolve } from "node:path";

import { ChildProcessSpawner } from "effect/process";
import {
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Layer,
  RcMap,
  Schedule,
  Stream,
  SubscriptionRef,
} from "effect";
import { RpcClient } from "effect/rpc";

import { Egress } from "#egress/egress.ts";
import { envFrom, EgressRules } from "#egress/rules.ts";
import { trusting } from "#egress/trusting.ts";
import { Environment, ExecError, FileError } from "#environment/environment.ts";
import { WorkspaceRpcs, workspaceOver } from "#environment/rpcs.ts";
import { callProgram } from "#program-calls.ts";
import type { Stopped } from "#programs.ts";
import { keptFor } from "#sandbox/keeping.ts";
import { workspaceFolder } from "#sandbox/workspace-inside.ts";
import { catching, trustThenRun } from "./catching.ts";
import { diskFills, type Limits, limiting, usual } from "./limits.ts";
import { lumkinInside, programInside } from "./program-inside.ts";
import { env, NotSealed, running, SealedSystem } from "./system.ts";

type Shape = typeof Environment.Service;

const temporaryFor = Duration.days(7);
const betweenClearing = Duration.days(1);

const clear = Effect.fnUntraced(function* (temporary: string) {
  const oldest = (yield* Clock.currentTimeMillis) - Duration.toMillis(temporaryFor);
  const old = ["!", "-newerct", `@${Math.floor(oldest / 1000)}`];

  yield* Effect.ignore(running(["find", temporary, "-xdev", "-mindepth", "1", ...old, "-delete"]));
});

const outer = () => ({
  PATH: process.env["PATH"],
  XDG_RUNTIME_DIR: process.env["XDG_RUNTIME_DIR"],
});

const make = Effect.fnUntraced(function* (data: string, temporaries: string, limits: Limits) {
  const { seal, newFolder } = yield* SealedSystem;
  const egress = yield* Egress;
  const rulesFor = yield* EgressRules;
  const scope = yield* Effect.scope;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const within = resolve(data);
  const limited = yield* limiting(limits);

  const real = async (parent: string, path: string) => {
    await mkdir(path, { recursive: true, mode: 0o700 });

    return (await realpath(path)) === join(await realpath(parent), relative(parent, path));
  };

  const open = Effect.fnUntraced(
    function* (folder: string) {
      const as = relative(within, folder);
      const temporary = join(temporaries, encodeURIComponent(as));
      const areReal = yield* Effect.promise(async () => {
        const checked = [await real(within, folder), await real(temporaries, temporary)];

        await chmod(temporary, 0o1777);

        return checked.every(Boolean);
      });

      if (!areReal) {
        return yield* new NotSealed({ message: "This workspace's folder is a link to another." });
      }
      yield* clear(temporary);
      const { shared, start } = yield* catching(folder, yield* newFolder);
      const sealed = yield* seal(
        {
          within,
          shared: [{ folder, as: workspaceFolder, writes: true }, ...programInside, ...shared],
          links: [{ at: as, to: workspaceFolder }],
          temporary,
          cwd: workspaceFolder,
          env: { ...env, ...trusting },
        },
        trustThenRun(lumkinInside(within, "workspace", workspaceFolder)),
      );
      const { command, fills, why } = yield* limited(sealed);
      const { connection, pid, stopped } = yield* callProgram(command, outer());
      const gone = yield* Deferred.make<never, Stopped>();

      yield* Effect.raceAllFirst([
        Effect.catch(stopped, (stopped) => Effect.flatMap(why(stopped), Effect.fail)),
        fills,
        diskFills(folder),
      ]).pipe(
        Effect.catch((stopped) =>
          Effect.forkIn(RcMap.invalidate(opened, folder), scope, { startImmediately: true }).pipe(
            Effect.andThen(Deferred.fail(gone, stopped)),
          ),
        ),
        Effect.forkScoped,
      );

      if (pid !== undefined) {
        yield* Effect.raceFirst(start(pid), Effect.ignore(Deferred.await(gone)));
      }
      const calls = yield* RpcClient.make(WorkspaceRpcs).pipe(Effect.provide(connection));

      return workspaceOver(calls, Deferred.await(gone), { workspace: "", cwd: workspaceFolder });
    },
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    Effect.provideService(Egress, egress),
  );

  const opened: RcMap.RcMap<string, Shape, NotSealed> = yield* RcMap.make({
    lookup: open,
    idleTimeToLive: keptFor,
  });

  const clearUnused = Effect.gen(function* () {
    const kept = yield* Effect.promise(() => readdir(temporaries).catch((): Array<string> => []));
    const inUse = new Set(yield* RcMap.keys(opened));

    for (const name of kept) {
      const folder = join(within, decodeURIComponent(name));
      const temporary = join(temporaries, name);

      if (!existsSync(folder)) {
        yield* Effect.promise(() => rm(temporary, { recursive: true, force: true }));
      } else if (!inUse.has(folder)) {
        yield* clear(temporary);
      }
    }
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("Couldn't clear old temporary files", cause)),
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
  );

  yield* Effect.forkScoped(Effect.repeat(clearUnused, Schedule.spaced(betweenClearing)));

  const at = (folder: string): Shape => {
    const workspace = RcMap.get(opened, folder).pipe(
      Effect.onError(() => RcMap.invalidate(opened, folder)),
    );
    const reach = (path: string) =>
      Effect.mapError(
        workspace,
        ({ message }) => new FileError({ reason: "Other", path, message }),
      );

    return Environment.of({
      cwd: workspaceFolder,
      readFile: (path, part) =>
        Stream.unwrap(Effect.map(reach(path), ({ readFile }) => readFile(path, part))),
      sizeOf: (path) => Effect.scoped(Effect.flatMap(reach(path), ({ sizeOf }) => sizeOf(path))),
      writeFile: (path, contents) =>
        Effect.scoped(Effect.flatMap(reach(path), ({ writeFile }) => writeFile(path, contents))),
      exec: (command, options) =>
        workspace.pipe(
          Effect.mapError(({ message }) => new ExecError({ message })),
          Effect.zip(SubscriptionRef.get(rulesFor(folder))),
          Effect.map(([{ exec }, rules]) =>
            exec(command, { ...options, env: { ...options.env, ...envFrom(rules) } }),
          ),
          Stream.unwrap,
        ),
    });
  };

  return { at };
});

export class SealedWorkspaces extends Context.Service<
  SealedWorkspaces,
  { readonly at: (folder: string) => Shape }
>()("lumkin/sealed/SealedWorkspaces") {
  static readonly layerIn = (data: string, temporaries: string, limits = usual) =>
    Layer.effect(SealedWorkspaces, make(data, temporaries, limits));
}
