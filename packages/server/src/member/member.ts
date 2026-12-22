import { join } from "node:path";

import { Context, Effect, Layer } from "effect";

import { dataDirectory } from "#data-directory.ts";

export class Member extends Context.Service<
  Member,
  { readonly id: string; readonly folder: string }
>()("lumkin/Member") {
  static readonly layer = (id: string) =>
    Layer.effect(
      Member,
      Effect.map(dataDirectory, (folder) => ({ id, folder: join(folder, "people", id) })),
    );
}
