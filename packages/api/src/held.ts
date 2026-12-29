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

const Times = {
  starts: Schema.String,
  ends: Schema.String,
  timeZone: Schema.NullOr(Schema.String),
  abroad: Schema.Boolean,
  nextDates: Schema.Array(Schema.String),
  lastDate: Schema.NullOr(Schema.String),
  goesOn: Schema.Boolean,
};

export const NoteToShare = Schema.Struct({ kind: Schema.Literal("note"), text: Schema.String });

export const EventToShare = Schema.Struct({
  kind: Schema.Literal("event"),
  title: Schema.String,
  place: Schema.String,
  notes: Schema.String,
  ...Times,
  calendar: Schema.NullOr(Schema.Struct({ id: Id, name: Schema.String })),
});

export const ShareAnswer = Schema.Literals(["always", "back", "record", "calendar"]);

export const WordsToShare = Schema.Struct({
  kind: Schema.Literal("share"),
  group: Schema.Struct({ threadId: Id, name: Schema.NullOr(Schema.String) }),
  words: Schema.String,
  why: Schema.String,
  from: Schema.Array(
    Schema.Struct({
      kind: Schema.Literals(["note", "event", "email"]),
      id: Schema.String,
      version: Schema.String,
    }),
  ),
  record: Schema.NullOr(Schema.Union([NoteToShare, EventToShare])),
  until: Schema.NullOr(Schema.Int),
});

export const HeldAction = Schema.Union([EmailToSend, InvitationToSend, WordsToShare]);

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
  "outdated",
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
  answer: Schema.NullOr(Schema.String),
  problem: Schema.NullOr(Schema.String),
  link: Schema.NullOr(Schema.String),
  replacedBy: Schema.NullOr(Id),
  changedAt: Schema.Int,
});
