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

const dinner = {
  kind: "invitation" as const,
  account: "ana@example.com",
  calendarId: uuid(2),
  event: null,
  title: "Dinner at ours",
  place: "At home",
  notes: "",
  starts: "2027-01-09T19:00:00",
  ends: "2027-01-09T22:00:00",
  timeZone: "Asia/Tokyo",
  abroad: false,
  repeats: null,
  nextDates: [],
  lastDate: null,
  goesOn: false,
  busy: true,
  visibility: "default" as const,
  videoCall: false,
  guests: [
    { name: "Maya", email: "maya@example.com" },
    { name: "Tom", email: "tom@example.com" },
  ],
  alsoTold: [],
};
const swimming = {
  ...dinner,
  title: "Swimming lessons for the little ones, at the pool by the station",
  place: "Riverside Pool, 3 Station Road",
  notes: "Bring a towel and a pound for the locker.\n\nParking is free after nine.",
  starts: "2027-01-09T10:00:00",
  ends: "2027-01-09T11:00:00",
  timeZone: "Asia/Singapore",
  abroad: true,
  repeats: "FREQ=WEEKLY;COUNT=10",
  nextDates: ["2027-01-16T10:00:00", "2027-01-23T10:00:00"],
  lastDate: "2027-03-13T10:00:00",
  videoCall: true,
  guests: [...dinner.guests, { name: "", email: "someone.with.a.long.address@example.com" }],
  alsoTold: [{ name: "Bo", email: "bo@example.com" }],
};
const trip = { ...dinner, title: "Trip", starts: "2027-02-05", ends: "2027-02-08", timeZone: null };

const busy = {
  kind: "share" as const,
  group: { threadId: uuid(3), name: "The Lims" },
  words: "Ana isn't free on the evening of 12 January.",
  why: "Cy asked who can make dinner.",
  from: [{ kind: "event" as const, id: uuid(4), version: "1" }],
  record: {
    kind: "event" as const,
    title: "Fertility clinic",
    place: "Shibuya",
    notes: "",
    starts: "2027-01-12T18:00",
    ends: "2027-01-12T19:00",
    timeZone: "Asia/Tokyo",
    abroad: false,
    nextDates: [],
    lastDate: null,
    goesOn: false,
    calendar: { id: uuid(5), name: "Family" },
  },
  until: null,
};
const allergy = {
  ...busy,
  words: "Leo is allergic to nuts.",
  why: "Cy asked for birthday cake ideas.",
  from: [{ kind: "note" as const, id: uuid(6), version: "" }],
  record: { kind: "note" as const, text: "Leo is allergic to nuts." },
};
const weekly = {
  ...busy,
  record: {
    ...busy.record,
    title: "Physiotherapy for the left knee",
    place: "Shibuya Sports Clinic, 3rd floor, 2-14-9 Dogenzaka, Shibuya City, Tokyo",
    notes: "Bring the referral and the last scan.\n\nThe side door is open after six.",
    nextDates: ["2027-01-19T18:00", "2027-01-26T18:00"],
    goesOn: true,
    calendar: { id: uuid(5), name: "ana.tanaka@example.com" },
  },
};
const fromEmail = {
  ...busy,
  from: [{ kind: "email" as const, id: "ana@example.com/1", version: "1" }],
  record: null,
};
const longer = {
  ...busy,
  group: {
    threadId: uuid(3),
    name: "Cousins, their children and everyone coming to Hakone in March",
  },
  words:
    "Ana's flight lands at Haneda at 16:40 on 12 March, so she can be at the station by about 18:30, and she has already booked the seven o'clock train for herself and the two girls.",
  why: "Cy is booking the taxi now and asked when everyone gets to the station that evening.",
};

const letter = (state: Held["state"], action: Held["action"] = service): Held => ({
  id: uuid(1),
  toolCallId: "call-1",
  action,
  state,
  goesAt: null,
  question: null,
  answer: null,
  problem: null,
  link: null,
  replacedBy: null,
  changedAt: Date.UTC(2026, 11, 29),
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
  pressed: {
    props: props(letter("waiting")),
    model: { ...model, pressedAt: Date.UTC(2026, 11, 29) },
  },
  "not-reached": { props: props(letter("waiting")), model: { ...model, failed: true } },
  going: { props: props(letter("going")), model },
  sending: { props: props(letter("sending")), model },
  asked: {
    props: props({
      ...letter("asked"),
      question: {
        title: "Allow lumkin to use send_message for this recipient?",
        message: "To: hello@northgarage.example\n\nSubject: Moving my car's service",
        choices: [
          { value: "ALLOW_ONCE", label: "Allow once" },
          { value: "ALLOW_AUDIENCE_ALWAYS", label: "Always allow for this recipient" },
          { value: "ALLOW_TOOL_ALWAYS", label: "Always allow this tool" },
          { value: "DENY_ONCE", label: "Don't allow" },
        ],
      },
    }),
    model,
  },
  "asked-for-several": {
    props: props({
      ...letter("asked", { ...service, to: [...service.to, "bookings@northgarage.example"] }),
      question: {
        title: "Allow lumkin to use send_message for this recipient?",
        message: "To: hello@northgarage.example\n\nSubject: Moving my car's service",
        choices: [
          { value: "ALLOW_ONCE", label: "Allow once" },
          { value: "ALLOW_AUDIENCE_ALWAYS", label: "Always allow for this recipient" },
          { value: "ALLOW_TOOL_ALWAYS", label: "Always allow this tool" },
          { value: "DENY_ONCE", label: "Don't allow" },
        ],
      },
    }),
    model,
  },
  "asked-something-new": {
    props: props({
      ...letter("asked"),
      question: {
        title: "Allow Lumkin to send this email?",
        message: "**Send to hello@northgarage.example?**\n\nIt will be sent from ana@example.com.",
        choices: [
          { value: "ALLOW_ONCE", label: "Allow once" },
          { value: "ALLOW_TODAY", label: "Allow for today" },
          { value: "DENY_ONCE", label: "Don't allow" },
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
  invitation: { props: props(letter("waiting", dinner)), model },
  "invitation-later": {
    props: props(
      letter("waiting", {
        ...dinner,
        starts: "2027-01-09T19:30:00",
        ends: "2027-01-09T22:30:00",
        guests: [...dinner.guests, { name: "Cy", email: "cy@example.com" }],
      }),
      letter("replaced", dinner),
    ),
    model,
  },
  "invitation-with-everything": { props: props(letter("waiting", swimming), null, true), model },
  "invitation-all-day": { props: props(letter("waiting", trip)), model },
  "invitation-going": { props: props(letter("going", dinner)), model },
  "invitation-failed": { props: props(letter("failed", dinner)), model },
  "invitation-just-sent": {
    props: props(letter("done", dinner)),
    model: { ...model, postmarked: false },
  },
  "invitation-sent": { props: props(letter("done", dinner)), model },
  "invitation-sent-opened": {
    props: props(letter("done", swimming)),
    model: { ...model, opened: true },
  },
  "invitation-discarded": { props: props(letter("dropped", dinner)), model },
  "invitation-earlier": { props: props(letter("replaced", dinner)), model },
  share: { props: props(letter("waiting", busy)), model },
  "share-long": { props: props(letter("waiting", longer)), model },
  "share-no-name": {
    props: props(letter("waiting", { ...busy, group: { ...busy.group, name: null } })),
    model,
  },
  "share-other-words": {
    props: props(
      letter("waiting", { ...busy, words: "Ana can join after 8 on 12 January." }),
      letter("replaced", busy),
    ),
    model,
  },
  "share-from-email": { props: props(letter("waiting", fromEmail)), model },
  "share-always-event": { props: props(letter("asked", busy)), model },
  "share-always-repeating": { props: props(letter("asked", weekly)), model },
  "share-always-no-calendar": {
    props: props(letter("asked", { ...busy, record: { ...busy.record, calendar: null } })),
    model,
  },
  "share-note": { props: props(letter("waiting", allergy)), model },
  "share-note-no-name": {
    props: props(letter("waiting", { ...allergy, group: { ...allergy.group, name: null } })),
    model,
  },
  "shared-note": { props: props(letter("done", allergy)), model },
  "share-always-going": {
    props: props({ ...letter("going", busy), answer: "record" }),
    model,
  },
  "shared-always": { props: props({ ...letter("done", busy), answer: "record" }), model },
  "shared-calendar": { props: props({ ...letter("done", busy), answer: "calendar" }), model },
  "share-going": { props: props(letter("going", busy)), model },
  "share-failed": { props: props(letter("failed", busy)), model },
  shared: { props: props(letter("done", busy)), model },
  "shared-opened": { props: props(letter("done", busy)), model: { ...model, opened: true } },
  "share-not-allowed": { props: props(letter("dropped", busy)), model },
  "share-outdated": { props: props(letter("outdated", busy)), model },
  "no-subject": { props: props(letter("waiting", { ...service, subject: "" })), model },
  "endless-subject": {
    props: props(
      letter("waiting", { ...service, subject: `${renewal.subject}. `.repeat(3).trim() }),
    ),
    model,
  },
});
