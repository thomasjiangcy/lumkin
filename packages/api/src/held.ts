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

export const Invited = Schema.Struct({ name: Schema.String, email: Schema.String });

export const InvitationToSend = Schema.Struct({
  kind: Schema.Literal("invitation"),
  account: Schema.String,
  calendarId: Id,
  event: Schema.NullOr(
    Schema.Struct({
      id: Id,
      on: Schema.NullOr(Schema.String),
      which: Schema.NullOr(Schema.Literals(["this", "all"])),
      asShown: Schema.String,
    }),
  ),
  title: Schema.String,
  place: Schema.String,
  notes: Schema.String,
  starts: Schema.String,
  ends: Schema.String,
  timeZone: Schema.NullOr(Schema.String),
  abroad: Schema.Boolean,
  repeats: Schema.NullOr(Schema.String),
  nextDates: Schema.Array(Schema.String),
  lastDate: Schema.NullOr(Schema.String),
  goesOn: Schema.Boolean,
  busy: Schema.Boolean,
  visibility: Schema.Literals(["default", "public", "private"]),
  videoCall: Schema.Boolean,
  guests: Schema.Array(Invited),
  alsoTold: Schema.Array(Invited),
});

export const HeldAction = Schema.Union([EmailToSend, InvitationToSend]);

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
