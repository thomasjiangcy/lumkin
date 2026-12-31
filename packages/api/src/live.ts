import { Schema } from "effect";

export const Spot = Schema.Struct({ x: Schema.Finite, y: Schema.Finite });

export const Doing = Schema.Literals(["open", "tap", "fill", "press", "scroll", "back"]);
export type Doing = typeof Doing.Type;

export const LivePage = Schema.Struct({
  type: Schema.Literal("page"),
  address: Schema.NullOr(Schema.String),
  doing: Schema.NullOr(Doing),
  at: Schema.NullOr(Spot),
  taken: Schema.Boolean,
  canGoBack: Schema.Boolean,
});
export type LivePage = typeof LivePage.Type;

export const LiveScreen = Schema.Struct({
  type: Schema.Literal("screen"),
  width: Schema.Int,
  height: Schema.Int,
  tops: Schema.Array(Schema.Int),
});

export const Field = Schema.Struct({
  id: Schema.String,
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
  kind: Schema.String,
  name: Schema.String,
  label: Schema.String,
  autocomplete: Schema.String,
  inputMode: Schema.String,
  longest: Schema.NullOr(Schema.Int),
  choices: Schema.NullOr(
    Schema.Array(Schema.Struct({ label: Schema.String, isOff: Schema.Boolean })),
  ),
  value: Schema.NullOr(Schema.String),
  isEmpty: Schema.Boolean,
  isFocused: Schema.Boolean,
});
export type Field = typeof Field.Type;

export const LiveFields = Schema.Struct({
  type: Schema.Literal("fields"),
  fields: Schema.Array(Field),
});

export const FromBrowser = Schema.Union([
  LivePage,
  LiveScreen,
  LiveFields,
  Schema.Struct({ type: Schema.Literal("ping"), sent: Schema.Finite }),
]);
export type FromBrowser = typeof FromBrowser.Type;

export const LiveWorking = Schema.Struct({
  type: Schema.Literal("working"),
  working: Schema.Boolean,
  needsYou: Schema.Boolean,
});

export const Reopening = Schema.Struct({ type: Schema.Literal("reopening") });

export const ToWatcher = Schema.Union([...FromBrowser.members, LiveWorking, Reopening]);
export type ToWatcher = typeof ToWatcher.Type;

export const Viewing = Schema.Union([
  Schema.Struct({ type: Schema.Literal("drew"), frame: Schema.Int }),
  Schema.Struct({ type: Schema.Literal("start-over") }),
  Schema.Struct({ type: Schema.Literal("pong"), sent: Schema.Finite }),
  Schema.Struct({ type: Schema.Literal("show"), on: Schema.Boolean }),
]);
export type Viewing = typeof Viewing.Type;

const longestText = 20_000;

export const Pointing = Schema.Union([
  Schema.Struct({ type: Schema.Literal("move"), x: Schema.Int, y: Schema.Int }),
  Schema.Struct({ type: Schema.Literal("button"), down: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("wheel"), x: Schema.Finite, y: Schema.Finite }),
]);
export type Pointing = typeof Pointing.Type;

export const Typing = Schema.Union([
  Schema.Struct({ type: Schema.Literal("focus"), field: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("write"),
    field: Schema.String,
    text: Schema.String.check(Schema.isMaxLength(longestText)),
  }),
  Schema.Struct({ type: Schema.Literal("key"), key: Schema.String }),
]);
export type Typing = typeof Typing.Type;

export const PageSize = Schema.Struct({ width: Schema.Int, height: Schema.Int });
export type PageSize = typeof PageSize.Type;

const GoingBack = Schema.Struct({ type: Schema.Literal("back") });
const Resizing = Schema.Struct({ type: Schema.Literal("resize"), size: PageSize });

export const ToBrowser = Schema.Union([
  ...Viewing.members,
  ...Pointing.members,
  ...Typing.members,
  GoingBack,
  Resizing,
]);
export type ToBrowser = typeof ToBrowser.Type;

export const FromWatcher = Schema.Union([
  ...ToBrowser.members,
  Schema.Struct({ type: Schema.Literal("take-over"), size: PageSize }),
  Schema.Struct({ type: Schema.Literal("hand-back") }),
]);
export type FromWatcher = typeof FromWatcher.Type;

export const pageClosed = 4404;

export const HandingOver = Schema.Struct({
  message: Schema.String,
  needs: Schema.Literals(["sign-in", "code", "payment", "person-check", "other"]),
  site: Schema.String,
});
