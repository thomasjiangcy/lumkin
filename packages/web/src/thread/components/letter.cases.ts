import { Case } from "@effect/ui/testing";

import type { Held } from "#domain/held.ts";
import { uuid } from "#workbench/uuid.ts";
import { LetterNoDeps } from "./letter.ts";

const service = {
  kind: "email" as const,
  account: "ana@example.com",
  to: ["hello@northgarage.example"],
  cc: [],
  bcc: [],
  subject: "Moving my car's service",
  text: `Hi,

My car is booked in for its yearly service on Tuesday 5 January, but I can't make it that day any more.

Would Thursday 7 January work instead? I could drop it off first thing in the morning and pick it up any time before you close. If Thursday is full, please let me know which other days you have that week.

Thanks,
Ana`,
  replyTo: null,
};

const boiler = "Could you arrange that?";
const renewal = {
  ...service,
  to: ["okafor@linden.example"],
  cc: ["sam@example.com"],
  subject: "Our lease renewal for 14 Linden Road, and the four things to settle before we sign",
  text: `Dear Ms Okafor,

Thank you for sending over the renewal for 14 Linden Road. We'd love to stay for another two years, and most of it looks right to us. There are four things we'd like to settle before we sign.

First, the rent. The letter says it goes up by 6% in March. When we spoke in October we agreed on 4%, as the bathroom was out of use for most of the summer. Could you correct that in the contract?

Second, the boiler. It has gone out five times since November, and the engineer who came on 12 December said the pump needs replacing. ${boiler}

Third, the bedroom window still doesn't close all the way. We've kept it taped since the storm, but the room is cold and the frame is starting to swell. We're happy to be home whenever someone can look at it.

Last, we'd like to repaint the hall ourselves, in white, and cover the cost. Please let us know if that's all right with you, or if you'd rather use your own painter.

If it's easier to talk this through, we're both home most evenings after six. Otherwise we'll sign as soon as we get the corrected copy.

With thanks,
Ana and Sam Reyes`,
};
const withDate = {
  ...renewal,
  text: renewal.text.replace(boiler, "Could you have that done by 15 January?"),
};

const letter = (state: Held["state"], action: Held["action"] = service): Held => ({
  id: uuid(1),
  toolCallId: "call-1",
  action,
  state,
  goesAt: null,
  question: null,
  problem: null,
  link: null,
  replacedBy: null,
  changedAt: 1,
});

const props = (held: Held, before: Held | null = null, showFrom = false) => ({
  held,
  before,
  showFrom,
});

const model = {
  pressedAt: null,
  failed: false,
  folds: false,
  all: false,
  opened: false,
  postmarked: true,
};

export const LetterCases = Case.make(LetterNoDeps, {
  waiting: { props: props(letter("waiting")), model },
  "from-one-of-two": { props: props(letter("waiting"), null, true), model },
  long: { props: props(letter("waiting", renewal)), model },
  "long-open": {
    props: props(letter("waiting", renewal)),
    model: { ...model, folds: true, all: true },
  },
  "a-little-changed": {
    props: props(letter("waiting", withDate), letter("replaced", renewal)),
    model,
  },
  "someone-added": {
    props: props(
      letter("waiting", { ...service, to: [...service.to, "bookings@northgarage.example"] }),
      letter("replaced"),
    ),
    model,
  },
  pressed: { props: props(letter("waiting")), model: { ...model, pressedAt: 1 } },
  "not-reached": { props: props(letter("waiting")), model: { ...model, failed: true } },
  going: { props: props(letter("going")), model },
  sending: { props: props(letter("sending")), model },
  asked: {
    props: props({
      ...letter("asked"),
      question: {
        title: "Allow Lumkin to send this email?",
        message: "**Send to hello@northgarage.example?**\n\nIt will be sent from ana@example.com.",
        choices: [
          { value: "ONCE", label: "Allow once" },
          { value: "ALWAYS", label: "Always allow Lumkin to send email" },
          { value: "NO", label: "Don't allow" },
        ],
      },
    }),
    model,
  },
  failed: { props: props(letter("failed")), model },
  "just-sent": { props: props(letter("done")), model: { ...model, postmarked: false } },
  sent: { props: props(letter("done")), model },
  "sent-to-several": { props: props(letter("done", renewal)), model },
  "sent-opened": { props: props(letter("done", renewal)), model: { ...model, opened: true } },
  discarded: { props: props(letter("dropped")), model },
  "earlier-version": { props: props(letter("replaced", renewal)), model },
  unsure: { props: props(letter("unsure")), model },
  "no-subject": { props: props(letter("waiting", { ...service, subject: "" })), model },
  "endless-subject": {
    props: props(
      letter("waiting", { ...service, subject: `${renewal.subject}. `.repeat(3).trim() }),
    ),
    model,
  },
});
