import { Layer } from "effect";

import * as Serve from "#cli/serve.ts";
import { environmentsIn, environmentsInData } from "#environment/environments.ts";
import { Workspaces } from "#environment/workspaces.ts";
import { SnapshotPackages } from "#snapshots/packages.ts";

export const localIn = (folder: string) =>
  environmentsIn(folder).pipe(Layer.provide(Workspaces.layerLocal));

export const NoSnapshots = Layer.merge(Workspaces.layerLocal, SnapshotPackages.layer);

export const localInData = environmentsInData.pipe(Layer.provide(Workspaces.layerLocal));

export const lumkinWith = (services: Parameters<typeof Serve.lumkinWith>[0] = {}) =>
  Serve.lumkinWith({ workspaces: Workspaces.layerLocal, ...services });

export const Lumkin = lumkinWith();
