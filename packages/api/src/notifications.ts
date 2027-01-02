import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";

import { UpcomingEvent } from "./events.ts";
import { Id } from "./ids.ts";
import { SignedIn } from "./login.ts";
import { RelayAddress } from "./relay.ts";

const matching = (pattern: RegExp) => Schema.String.check(Schema.isPattern(pattern));

const key = matching(/^[A-Za-z0-9+/]{43}=$/);

export const DirectDevice = Schema.Struct({
  token: matching(/^[0-9a-f]{64,200}$/),
  app: matching(/^[A-Za-z0-9.-]{1,155}$/),
  team: matching(/^[A-Z0-9]{10}$/),
  sandbox: Schema.Boolean,
  key,
});

export const RelayedDevice = Schema.Struct({ address: RelayAddress, key });

export const PushDevice = Schema.Union([RelayedDevice, DirectDevice]);

export const NotificationsState = Schema.Struct({
  on: Schema.Boolean,
  ready: Schema.Boolean,
  canSetUp: Schema.Boolean,
  relay: Schema.Boolean,
});

export const UnreadNotice = Schema.Struct({
  kind: Schema.Literals(["answer", "message", "card", "reminder", "failed"]),
  thread: Schema.String,
  event: Id,
  name: Schema.optionalKey(Schema.String),
  note: Schema.optionalKey(Schema.Boolean),
  topic: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
  about: Schema.optionalKey(UpcomingEvent),
});

export const NotificationsGroup = HttpApiGroup.make("notifications")
  .add(HttpApiEndpoint.get("state", "/notifications", { success: NotificationsState }))
  .add(
    HttpApiEndpoint.get("unread", "/notifications/unread", {
      success: Schema.Array(UnreadNotice),
    }),
  )
  .add(HttpApiEndpoint.put("turnOn", "/notifications", { payload: PushDevice }))
  .add(HttpApiEndpoint.delete("turnOff", "/notifications"))
  .middleware(SignedIn);
