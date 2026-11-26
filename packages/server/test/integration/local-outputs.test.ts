import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, FileSystem, Layer } from "effect";

import { layer } from "#tools/outputs/local.ts";
import { outputStoreSuite } from "./output-store.ts";

const Local = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return layer(yield* fs.makeTempDirectoryScoped());
}).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));

outputStoreSuite("local outputs", Local);
