import { flow, Schema, Struct, Tuple } from "effect";

import { Id } from "./ids.ts";
import { Content, StoredFile, Text } from "./content.ts";
import { Connected, ModelProvider } from "./providers.ts";

export const turnFinished = "turn-finished";

const Usage = Schema.Struct({
  input: Schema.Int,
  output: Schema.Int,
  cacheRead: Schema.Int,
  cacheWrite: Schema.Int,
  reasoning: Schema.optionalKey(Schema.Int),
});

const ProviderData = Schema.optionalKey(Schema.Record(Schema.String, Schema.NullOr(Schema.Json)));

export const Said = Schema.Struct({
  at: Schema.Int,
  from: Schema.String,
  forwardedFrom: Schema.optionalKey(Schema.String),
  text: Schema.String,
});

export const Arrivals = Schema.Struct({
  told: Schema.Array(Schema.Struct({ at: Schema.Int, text: Schema.String })),
  new: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      source: Schema.String,
      account: Schema.String,
      from: Schema.String,
      at: Schema.Int,
      title: Schema.String,
      text: Schema.String,
    }),
  ),
});

export const RepliedTo = Schema.Struct({
  queueId: Schema.optionalKey(Id),
  eventId: Schema.optionalKey(Id),
  from: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
  quote: Schema.optionalKey(Schema.String),
});

export const Reacted = Schema.Struct({
  authorId: Id,
  authorName: Schema.optionalKey(Schema.String),
  to: RepliedTo,
  reaction: Schema.optionalKey(Schema.String),
  receivedAt: Schema.Int,
});

export const Deleted = Schema.Struct({ queueId: Id });

export const Input = Schema.Struct({
  queueId: Id,
  authorId: Id,
  authorName: Schema.optionalKey(Schema.String),
  forwardedFrom: Schema.optionalKey(Schema.String),
  repliedTo: Schema.optionalKey(RepliedTo),
  corrects: Schema.optionalKey(Id),
  automationId: Schema.optionalKey(Id),
  receivedAt: Schema.Int,
  content: Content,
  recent: Schema.optionalKey(Schema.Array(Said)),
  arrivals: Schema.optionalKey(Arrivals),
  background: Schema.optionalKey(Schema.String),
  whileWorking: Schema.optionalKey(Schema.Boolean),
});

export const ModelFailure = Schema.Struct({
  message: Schema.String,
  reason: Schema.optionalKey(Schema.String),
  resetAt: Schema.optionalKey(Schema.Int),
  provider: Schema.optionalKey(ModelProvider),
});

const ModelPart = Schema.Union([
  Schema.Struct({ type: Schema.Literal("text"), text: Schema.String }),
  Schema.Struct({ type: Schema.Literal("thinking"), thinking: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("toolCall"),
    id: Schema.String,
    name: Schema.String,
    arguments: Schema.Json,
  }),
]);

export const ModelResponded = Schema.Struct({
  api: Schema.String,
  provider: Schema.String,
  model: Schema.String,
  setupId: Schema.optionalKey(Id),
  content: Schema.Array(
    ModelPart.mapMembers(Tuple.map(Schema.fieldsAssign({ providerData: ProviderData }))),
  ),
  usage: Usage,
  stopReason: Schema.Literals(["stop", "length", "toolUse", "error"]),
  error: Schema.optionalKey(ModelFailure),
  unopened: Schema.optionalKey(Schema.Array(Schema.String)),
  stillRunning: Schema.optionalKey(Schema.Array(Schema.String)),
  lentBy: Schema.optionalKey(Id),
});

export const repliedStops = ["stop", "length"] as const;

export const isReply = ({ stopReason }: typeof ModelResponded.Type) =>
  repliedStops.some((stop) => stop === stopReason);

export const ToolStarted = Schema.Struct({
  toolCallId: Schema.String,
  name: Schema.String,
  arguments: Schema.Json,
});

export const Page = Schema.Struct({
  url: Schema.String,
  title: Schema.optionalKey(Schema.String),
});

export const TouchedFile = Schema.Struct({
  path: Schema.String,
  added: Schema.optionalKey(Schema.Int),
  removed: Schema.optionalKey(Schema.Int),
});

export const Poll = Schema.Struct({
  question: Schema.String,
  options: Schema.Array(Schema.String),
  several: Schema.Boolean,
});

export const ToolFinished = Schema.Struct({
  toolCallId: Schema.String,
  content: Content,
  isError: Schema.Boolean,
  asked: Schema.optionalKey(Schema.Boolean),
  stopped: Schema.optionalKey(Schema.Boolean),
  skipped: Schema.optionalKey(Schema.Boolean),
  sent: Schema.optionalKey(Schema.Array(StoredFile)),
  originals: Schema.optionalKey(Schema.Boolean),
  pages: Schema.optionalKey(Schema.Array(Page)),
  file: Schema.optionalKey(TouchedFile),
  thread: Schema.optionalKey(Id),
  held: Schema.optionalKey(Id),
  reacted: Schema.optionalKey(Schema.Struct({ to: Id, reaction: Schema.String })),
  poll: Schema.optionalKey(Poll),
});

export const Answered = Schema.Struct({
  toolCallId: Schema.String,
  answer: Schema.Literals(["connected", "declined", "settled"]),
  connected: Schema.optionalKey(Connected),
  result: Schema.optionalKey(Schema.String),
});

export const UpcomingEvent = Schema.Struct({
  title: Schema.String,
  place: Schema.String,
  from: Schema.Int,
  to: Schema.Int,
  allDay: Schema.Boolean,
});

export const NookResult = Schema.Struct({
  id: Id,
  name: Schema.String,
  threadId: Id,
  state: Schema.Literals(["asking", "published", "failed"]),
  text: Schema.String,
  link: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(ModelFailure),
});

export const ScriptFailed = Schema.Struct({
  automationId: Id,
  name: Schema.String,
  instructions: Schema.String,
  command: Schema.String,
  postsOutput: Schema.Boolean,
  problem: Schema.Literals(["error", "too-long", "too-much", "cut-off"]),
  exitCode: Schema.optionalKey(Schema.Int),
  output: Schema.String,
});

export const BrowserReturned = Schema.Struct({
  page: Schema.NullOr(
    Schema.Struct({ id: Schema.String, address: Schema.String, title: Schema.String }),
  ),
});

export const CardToShare = Schema.Struct({
  id: Id,
  group: Schema.NullOr(Schema.String),
  why: Schema.String,
});

export const DrawnAs = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("sign-in"), id: Id }),
  Schema.Struct({ kind: Schema.Literal("release"), version: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("nook-setup"),
    askedBy: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("group-failure"),
    eventId: Id,
    group: Schema.NullOr(Schema.String),
    run: Schema.NullOr(Schema.String),
    error: Schema.NullOr(ModelFailure),
  }),
]);

export const Sent = Schema.Struct({
  automationId: Schema.optionalKey(Id),
  name: Schema.optionalKey(Schema.String),
  runThreadId: Schema.optionalKey(Id),
  event: Schema.optionalKey(UpcomingEvent),
  card: Schema.optionalKey(CardToShare),
  drawnAs: Schema.optionalKey(DrawnAs),
  content: Schema.Array(Text),
});

export const RunFailed = Schema.Struct({
  automationId: Id,
  name: Schema.String,
  runThreadId: Id,
  error: Schema.optionalKey(ModelFailure),
  lent: Schema.optionalKey(Schema.Struct({ by: Id, error: Schema.optionalKey(ModelFailure) })),
});

export const TurnFinished = Schema.Struct({
  reason: Schema.Literals(["done", "failed", "stopped"]),
});

export const Compacted = Schema.Struct({
  upTo: Schema.Int,
  summary: Schema.optionalKey(Schema.String),
  recent: Schema.optionalKey(Schema.Array(Said)),
  provider: Schema.optionalKey(Schema.String),
  model: Schema.optionalKey(Schema.String),
  setupId: Schema.optionalKey(Id),
  usage: Schema.optionalKey(Usage),
});

const plainKind = <const Type extends string, Data extends Schema.Top>(type: Type, data: Data) =>
  Schema.Struct({ type: Schema.Literal(type), data });

export const logged = Tuple.map(
  Schema.fieldsAssign({ id: Id, seq: Schema.Int, threadId: Id, createdAt: Schema.Int }),
);

export const ThreadEvent = Schema.Union([
  plainKind("input", Input.mapFields(Struct.omit(["recent", "arrivals", "background"]))),
  plainKind(
    "model-responded",
    ModelResponded.mapFields(
      flow(Struct.omit(["setupId"]), Struct.assign({ content: Schema.Array(ModelPart) })),
    ),
  ),
  plainKind("tool-started", ToolStarted.mapFields(Struct.pick(["toolCallId"]))),
  plainKind("tool-finished", ToolFinished.mapFields(Struct.omit(["content"]))),
  plainKind("answered", Answered.mapFields(Struct.omit(["result"]))),
  plainKind("sent", Sent),
  plainKind("run-failed", RunFailed),
  plainKind(turnFinished, TurnFinished),
  plainKind("compacted", Compacted.mapFields(Struct.omit(["summary", "recent", "setupId"]))),
]).mapMembers(logged);
