import { Schema } from "effect";

export const Spot = Schema.Struct({ x: Schema.Finite, y: Schema.Finite });

export const Doing = Schema.Literals(["open", "tap", "fill", "press", "scroll", "back"]);
export type Doing = typeof Doing.Type;

export const LivePage = Schema.Struct({
  type: Schema.Literal("page"),
  address: Schema.NullOr(Schema.String),
  doing: Schema.NullOr(Doing),
  at: Schema.NullOr(Spot),
});
export type LivePage = typeof LivePage.Type;

export const LiveScreen = Schema.Struct({
  type: Schema.Literal("screen"),
  width: Schema.Int,
  height: Schema.Int,
  tops: Schema.Array(Schema.Int),
});

export const FromBrowser = Schema.Union([
  LivePage,
  LiveScreen,
  Schema.Struct({ type: Schema.Literal("ping"), sent: Schema.Finite }),
]);
export type FromBrowser = typeof FromBrowser.Type;

export const LiveWorking = Schema.Struct({
  type: Schema.Literal("working"),
  working: Schema.Boolean,
});

export const ToWatcher = Schema.Union([...FromBrowser.members, LiveWorking]);
export type ToWatcher = typeof ToWatcher.Type;

export const FromWatcher = Schema.Union([
  Schema.Struct({ type: Schema.Literal("drew"), frame: Schema.Int }),
  Schema.Struct({ type: Schema.Literal("start-over") }),
  Schema.Struct({ type: Schema.Literal("pong"), sent: Schema.Finite }),
  Schema.Struct({ type: Schema.Literal("show"), on: Schema.Boolean }),
]);
export type FromWatcher = typeof FromWatcher.Type;

export const pageClosed = 4404;
