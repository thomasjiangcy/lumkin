import { Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { FromBrowser, PageSize, ToBrowser } from "@lumkin/api/live.ts";
import { Stopped } from "#programs.ts";
import { Step } from "./steps.ts";

export const Elsewhere = Schema.Struct({ runtime: Schema.String, address: Schema.String });
export type Elsewhere = typeof Elsewhere.Type;

export const RunningBrowser = Schema.Union([
  Schema.Struct({ type: Schema.Literal("elsewhere"), connect: Elsewhere }),
  Schema.Struct({
    type: Schema.Literal("own"),
    launch: Schema.Struct({
      runtime: Schema.String,
      executable: Schema.UndefinedOr(Schema.String),
      folder: Schema.String,
      alsoReach: Schema.Array(Schema.String),
      display: Schema.optionalKey(Schema.String),
      mostMemory: Schema.optionalKey(Schema.Finite),
      voxl: Schema.optionalKey(Schema.String),
    }),
  }),
]);
export type RunningBrowser = typeof RunningBrowser.Type;

export const Open = Schema.Struct({
  address: Schema.String,
  timeZone: Schema.String,
  locale: Schema.String,
});
export type Open = typeof Open.Type;

export const Act = Schema.Struct({ page: Schema.String, steps: Schema.Array(Step) });
export type Act = typeof Act.Type;

export const Missing = Schema.Struct({
  kind: Schema.Literals(["stylesheet", "script"]),
  site: Schema.String,
  why: Schema.String,
});
export type Missing = typeof Missing.Type;

export const Seen = Schema.Struct({
  type: Schema.Literal("seen"),
  page: Schema.String,
  address: Schema.String,
  title: Schema.String,
  contents: Schema.String,
  picture: Schema.UndefinedOr(Schema.Uint8Array),
  refused: Schema.Boolean,
  missing: Schema.Array(Missing),
  notDone: Schema.UndefinedOr(Schema.String),
});
export type Seen = typeof Seen.Type;

export const Outcome = Schema.Union([
  Seen,
  Schema.Struct({ type: Schema.Literal("unseen"), why: Schema.String }),
  Schema.Struct({ type: Schema.Literal("not-open") }),
  Schema.Struct({ type: Schema.Literal("taken"), stepsTaken: Schema.Int }),
]);
export type Outcome = typeof Outcome.Type;

export const OpenPage = Schema.Struct({
  id: Schema.String,
  address: Schema.String,
  title: Schema.String,
});
export type OpenPage = typeof OpenPage.Type;

export const Answer = Schema.Struct({
  seen: Outcome,
  open: Schema.Array(OpenPage),
  watchable: Schema.Boolean,
});
export type Answer = typeof Answer.Type;

export const Watch = Schema.Struct({ watcher: Schema.String });
export const Tell = Schema.Struct({ watcher: Schema.String, messages: Schema.Array(ToBrowser) });
export const TakeOver = Schema.Struct({ size: PageSize });
export const HandedBack = Schema.Struct({
  page: Schema.NullOr(OpenPage),
});
export type HandedBack = typeof HandedBack.Type;
export const Shown = Schema.Union([Schema.Uint8Array, FromBrowser]);
export type Shown = typeof Shown.Type;

export class BrowserRpcs extends RpcGroup.make(
  Rpc.make("start", { payload: RunningBrowser, error: Stopped }),
  Rpc.make("open", { payload: Open, success: Answer, error: Stopped }),
  Rpc.make("act", { payload: Act, success: Answer, error: Stopped }),
  Rpc.make("watch", { payload: Watch, success: Shown, error: Stopped, stream: true }),
  Rpc.make("tell", { payload: Tell, error: Stopped }),
  Rpc.make("takeOver", { payload: TakeOver, error: Stopped }),
  Rpc.make("handBack", { success: Schema.NullOr(HandedBack), error: Stopped }),
) {}
