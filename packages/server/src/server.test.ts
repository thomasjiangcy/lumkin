import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, layer } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpClient } from "effect/http";

import { Server } from "./server.ts";

layer(Server.pipe(Layer.provideMerge(NodeHttpServer.layerTest)))("server", (it) => {
  it.effect("reports that it is healthy", () =>
    Effect.gen(function* () {
      const response = yield* HttpClient.get("/health");

      expect(response.status).toBe(200);
      expect(yield* response.json).toEqual({ status: "ok" });
    }),
  );
});
