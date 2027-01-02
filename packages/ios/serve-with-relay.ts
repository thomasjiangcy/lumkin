import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, Layer, Logger } from "effect";

import { lumkinWith } from "../server/src/cli/serve.ts";
import { PushRelay } from "../server/src/connections/push-relay.ts";

const [, , relay = ""] = process.argv;

Layer.launch(lumkinWith({ pushRelay: PushRelay.layerAt(relay) })).pipe(
  Effect.provide(NodeServices.layer),
  Effect.provideService(Logger.LogToStderr, true),
  NodeRuntime.runMain,
);
