import { join, resolve } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { Context, Effect, Layer, Option, Stream } from "effect";

import { dataDirectory } from "#data-directory.ts";
import { Egress } from "#egress/egress.ts";
import { SealedSystem } from "#sealed/system.ts";
import { SealedWorkspaces } from "#sealed/workspaces.ts";
import { type Image, lumkinWorkspace } from "#snapshots/image.ts";
import { SnapshotPackages } from "#snapshots/packages.ts";
import type { ServerImage } from "#snapshots/server-image.ts";
import { runtime } from "#unpacked.ts";
import type { Environment } from "./environment.ts";
import { local } from "./local.ts";

export class Workspaces extends Context.Service<
  Workspaces,
  {
    readonly at: (folder: string) => Effect.Effect<typeof Environment.Service>;
    readonly images: Stream.Stream<ReadonlyArray<Image>>;
    readonly serverImage: Option.Option<ServerImage>;
  }
>()("lumkin/environment/Workspaces") {
  static readonly layerLocal = Layer.effect(
    Workspaces,
    Effect.gen(function* () {
      const services = yield* Effect.context<Effect.Services<ReturnType<typeof local>>>();

      return {
        at: (folder) => Effect.orDie(Effect.provide(local(folder), services)),
        images: Stream.succeed([]),
        serverImage: Option.none(),
      };
    }),
  ).pipe(Layer.provide(NodeServices.layer));

  static readonly layerOverSealed = Layer.effect(
    Workspaces,
    Effect.gen(function* () {
      const { at } = yield* SealedWorkspaces;

      const { images, keepReady, serverImage } = yield* SealedSystem;

      yield* keepReady;

      return {
        at: (folder) => Effect.succeed(at(resolve(folder))),
        images,
        serverImage: Option.some(serverImage),
      };
    }),
  );

  static readonly layerSealed = Effect.gen(function* () {
    const folder = join(yield* runtime, "sealed");
    const { extrasOf } = yield* SnapshotPackages;
    const system = SealedSystem.layerIn(folder, extrasOf(lumkinWorkspace.id));
    const workspaces = SealedWorkspaces.layerIn(
      resolve(yield* dataDirectory),
      join(folder, "temporary"),
    );

    return Workspaces.layerOverSealed.pipe(
      Layer.provide(workspaces),
      Layer.provide([system, Egress.layer]),
    );
  }).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));

  static readonly layerHere =
    process.platform === "linux" ? Workspaces.layerSealed : Workspaces.layerLocal;
}
