import { Schema } from "effect";

import { Id } from "./ids.ts";

export const EmailToSend = Schema.Struct({
  kind: Schema.Literal("email"),
  account: Schema.String,
  to: Schema.Array(Schema.String),
  cc: Schema.Array(Schema.String),
  bcc: Schema.Array(Schema.String),
  subject: Schema.String,
  text: Schema.String,
  replyTo: Schema.NullOr(Schema.String),
});

export const HeldAction = Schema.Union([EmailToSend]);

export const HeldState = Schema.Literals([
  "waiting",
  "going",
  "sending",
  "asked",
  "done",
  "dropped",
  "failed",
  "unsure",
  "replaced",
]);

export const HeldQuestion = Schema.Struct({
  message: Schema.String,
  title: Schema.String,
  choices: Schema.Array(Schema.Struct({ value: Schema.String, label: Schema.String })),
});

export const Held = Schema.Struct({
  id: Id,
  toolCallId: Schema.String,
  action: HeldAction,
  state: HeldState,
  goesAt: Schema.NullOr(Schema.Int),
  question: Schema.NullOr(HeldQuestion),
  problem: Schema.NullOr(Schema.String),
  link: Schema.NullOr(Schema.String),
  replacedBy: Schema.NullOr(Id),
  changedAt: Schema.Int,
});
