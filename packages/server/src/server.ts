import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import { LumkinApi } from "./api.ts";

const SystemHandlers = HttpApiBuilder.group(LumkinApi, "system", (handlers) =>
  handlers.handle("health", () => Effect.succeed({ status: "ok" } as const)),
);

const Routes = HttpApiBuilder.layer(LumkinApi).pipe(Layer.provide(SystemHandlers));

export const Server = HttpRouter.serve(Routes);
