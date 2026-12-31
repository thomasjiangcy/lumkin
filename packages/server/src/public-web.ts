import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import { Layer } from "effect";
import { globalHttpAgent, globalHttpsAgent } from "request-filtering-agent";

export const publicWeb = NodeHttpClient.layerNodeHttpNoAgent.pipe(
  Layer.provide(
    Layer.succeed(NodeHttpClient.HttpAgent, { http: globalHttpAgent, https: globalHttpsAgent }),
  ),
);
