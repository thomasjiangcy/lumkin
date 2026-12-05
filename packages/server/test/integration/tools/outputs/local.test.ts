import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, FileSystem, Layer } from "effect";

import * as LocalOutputs from "#tools/outputs/local.ts";
import { outputStoreSuite } from "./suite.ts";

const Local = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return LocalOutputs.layerAt(yield* fs.makeTempDirectoryScoped());
}).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));

outputStoreSuite("local outputs", Local);
