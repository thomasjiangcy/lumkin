import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";

import { SignedIn } from "./login.ts";

const matching = (pattern: RegExp) => Schema.String.check(Schema.isPattern(pattern));

export const PushDevice = Schema.Struct({
  token: matching(/^[0-9a-f]{64,200}$/),
  app: matching(/^[A-Za-z0-9.-]{1,155}$/),
  team: matching(/^[A-Z0-9]{10}$/),
  sandbox: Schema.Boolean,
  key: matching(/^[A-Za-z0-9+/]{43}=$/),
});

export const NotificationsGroup = HttpApiGroup.make("notifications")
  .add(HttpApiEndpoint.put("turnOn", "/notifications", { payload: PushDevice }))
  .add(HttpApiEndpoint.delete("turnOff", "/notifications"))
  .middleware(SignedIn);
