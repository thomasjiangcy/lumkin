import { type ChildProcess, spawn } from "node:child_process";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Option } from "effect";

import { Control } from "#control/control.ts";
import { setShared, sharedSetting } from "#control/settings.ts";
import { ServiceFailed } from "#machines/service.ts";
import { UpdateRequests } from "#releases/requests.ts";
import { Services } from "#releases/services.ts";
import { inControl } from "../../system/lumkin.ts";
import { eventually } from "../home.ts";

const service = { unit: "lumkin.service", data: "", health: "" };

const updater = (command: string, found = [service]) => {
  const started: Array<ChildProcess> = [];
  const isRunning = () =>
    started.some(({ exitCode, signalCode }) => exitCode === null && signalCode === null);

  return {
    started,
    isRunning,
    services: {
      ...Services.defaultValue(),
      find: () => Effect.succeed(found),
      startUpdater: () =>
        command === ""
          ? Effect.fail(new ServiceFailed({ message: "systemd-run isn't here." }))
          : Effect.sync(() => {
              started.push(spawn("sh", ["-c", command], { stdio: "ignore" }));

              return "";
            }),
      isUpdating: () => Effect.sync(isRunning),
    },
  };
};

const request = Effect.map(sharedSetting("update.request"), Option.getOrUndefined);

const running = <A, E>(
  directory: string,
  version: string,
  services: ReturnType<typeof updater>["services"],
  effect: Effect.Effect<A, E, UpdateRequests | Control>,
) =>
  inControl(
    directory,
    effect.pipe(
      Effect.provide(Layer.fresh(UpdateRequests.layerFor(version))),
      Effect.provideService(Services, services),
      Effect.provide(NodeServices.layer),
    ),
  );

const becomes = (expected: unknown) =>
  eventually(
    Effect.filterOrFail(request, (now) => JSON.stringify(now) === JSON.stringify(expected)),
  );

const newFolder = Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped());

const checked = <A, E>(test: Effect.Effect<A, E, Effect.Services<typeof newFolder>>) =>
  test.pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.live("starts one update when asked, and says so when it's still the old one after", () =>
  Effect.gen(function* () {
    const folder = yield* newFolder;
    const { services, started } = updater("sleep 1");
    const ask = Effect.flatMap(UpdateRequests, ({ request }) => request("0.2.0"));

    yield* running(
      folder,
      "0.1.0",
      services,
      Effect.gen(function* () {
        yield* Effect.all([ask, ask], { concurrency: "unbounded" });
        yield* becomes({ to: "0.2.0", step: "started" });
        yield* ask;
        yield* becomes({ to: "0.2.0", step: "failed" });
        expect(started).toHaveLength(1);
      }),
    );
    yield* running(folder, "0.1.0", services, Effect.sleep("300 millis"));
    expect(started).toHaveLength(1);

    yield* running(
      folder,
      "0.1.0",
      services,
      Effect.andThen(ask, becomes({ to: "0.2.0", step: "started" })),
    );
    expect(started).toHaveLength(2);
  }).pipe(checked),
);

it.live("keeps why the update failed", () =>
  Effect.gen(function* () {
    const { services } = updater("true");
    const because = { reason: "room", missing: 1.2e9 } as const;

    yield* running(
      yield* newFolder,
      "0.1.0",
      { ...services, whyFailed: () => Effect.succeed(because) },
      Effect.gen(function* () {
        yield* (yield* UpdateRequests).request("0.2.0");
        yield* becomes({ to: "0.2.0", step: "failed", because });
      }),
    );
  }).pipe(checked),
);

it.live("starts an update that was asked for before Lumkin stopped", () =>
  Effect.gen(function* () {
    const folder = yield* newFolder;
    const { services, started } = updater("true");

    yield* inControl(folder, setShared("update.request", { to: "0.2.0", step: "asked" }));
    yield* running(folder, "0.1.0", services, becomes({ to: "0.2.0", step: "failed" }));

    expect(started).toHaveLength(1);
  }).pipe(checked),
);

it.live("forgets the request once it's the new one and the updater is done", () =>
  Effect.gen(function* () {
    const folder = yield* newFolder;
    const { isRunning, services, started } = updater("sleep 1");

    yield* inControl(folder, setShared("update.request", { to: "0.2.0", step: "started" }));
    yield* services.startUpdater();
    yield* running(
      folder,
      "0.3.0",
      services,
      Effect.gen(function* () {
        yield* Effect.sleep("300 millis");
        expect(yield* request).toEqual({ to: "0.2.0", step: "started" });
        yield* becomes(undefined);
        expect(isRunning()).toBe(false);
      }),
    );
    expect(started).toHaveLength(1);
  }).pipe(checked),
);

for (const { why, command, found } of [
  { why: "no service runs it", command: "true", found: [] },
  { why: "the updater can't be started", command: "", found: [service] },
]) {
  it.live(`says the update failed when ${why}`, () =>
    Effect.gen(function* () {
      const { services, started } = updater(command, found);

      yield* running(
        yield* newFolder,
        "0.1.0",
        services,
        Effect.gen(function* () {
          yield* (yield* UpdateRequests).request("0.2.0");
          yield* becomes({ to: "0.2.0", step: "failed" });
        }),
      );
      expect(started).toHaveLength(0);
    }).pipe(checked),
  );
}
