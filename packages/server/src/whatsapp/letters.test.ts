import { expect, it } from "@effect/vitest";

import type { Held as HeldSchema } from "@lumkin/api/held.ts";
import { letterFor } from "#external/letters.ts";
import { letterMessages } from "./letters.ts";

const held = (
  state: (typeof HeldSchema.Type)["state"],
  text = "Is 7pm fine?",
): typeof HeldSchema.Type => ({
  id: "00000000-0000-4000-8000-000000000001",
  toolCallId: "call-1",
  action: {
    kind: "email",
    account: "ana@example.com",
    to: ["cy@example.com"],
    cc: [],
    bcc: [],
    subject: "Dinner",
    text,
    replyTo: null,
  },
  state,
  goesAt: null,
  question: null,
  answer: null,
  problem: null,
  link: null,
  replacedBy: null,
  changedAt: 1_798_500_000_000,
});

const of = (letter: typeof HeldSchema.Type) =>
  letterMessages(letterFor("en", letter, undefined, false));

const drawn = (...as: Parameters<typeof held>) => of(held(...as));

const id = "00000000-0000-4000-8000-000000000002";

const dinner = {
  title: "Dinner",
  place: "Shibuya",
  notes: "Bring nothing.",
  starts: "2027-01-09T19:00",
  ends: "2027-01-09T22:00",
  timeZone: "Asia/Tokyo",
  abroad: false,
  repeats: null,
  nextDates: [],
  lastDate: null,
  goesOn: false,
} as const;

const sharing = {
  kind: "share",
  group: { threadId: id, name: "The Lims" },
  words: "Ana isn't free on the 9th.",
  why: "Cy asked.",
  from: [{ kind: "event", id, version: "1" }],
  record: { ...dinner, kind: "event", calendar: { id, name: "Family" } },
  until: null,
} as const;

it("asks about a draft in one message, then answers with only what changed", () => {
  const [waiting] = drawn("waiting");
  const [done] = drawn("done");

  expect(waiting?.first.text).toBe("To cy@example.com\n\n*Dinner*\n\nIs 7pm fine?");
  expect(waiting?.first.buttons.flat()).toHaveLength(2);
  expect(waiting?.again).toEqual(waiting?.first);
  expect(done?.again).toEqual({ text: "*Dinner*\n\nSent", buttons: [] });
  expect(done?.looks).not.toBe(waiting?.looks);
});

it("puts the buttons of a long draft under a short message of their own", () => {
  const long = "word ".repeat(400).trim();
  const [body, asked, ...rest] = drawn("waiting", long);

  expect(rest).toEqual([]);
  expect(body?.first.text).toContain(long);
  expect(body?.first.buttons).toEqual([]);
  expect(asked?.first.text).toBe("*Dinner*");
  expect(asked?.first.buttons.flat()).toHaveLength(2);
});

it("says when an invitation is, and who it goes to", () => {
  const [waiting] = of({
    ...held("waiting"),
    action: {
      ...dinner,
      kind: "invitation",
      account: "ana@example.com",
      calendarId: id,
      event: null,
      busy: true,
      visibility: "default",
      videoCall: false,
      guests: [{ name: "Maya", email: "maya@example.com" }],
      alsoTold: [],
    },
  });

  expect(waiting?.first.text).toBe(
    "*Dinner*\nSaturday 9 January\n19:00 to 22:00\nShibuya\n\nMaya, maya@example.com\n\nBring nothing.",
  );
});

it("shows what would be shared beside the question, and again once it's answered", () => {
  const [waiting] = of({ ...held("waiting"), action: sharing });
  const [asked] = of({ ...held("asked"), action: sharing });
  const [done] = of({ ...held("done"), action: sharing });

  expect(waiting?.first.text).toBe(
    "*Share with The Lims?*\n\nCy asked.\n\n> Ana isn't free on the 9th.",
  );
  expect(asked?.first.text).toBe(
    "*Always share this with The Lims?*\nThey can see all of this, and any later changes.\n\n> *Dinner*\n> Saturday 9 January\n> 19:00 to 22:00\n> Shibuya\n> On the Family calendar\n> \n> Bring nothing.",
  );
  expect(done?.again.text).toBe("> Ana isn't free on the 9th.\n\nShared");
});

it("asks once whether a group can know a note", () => {
  const [waiting] = of({
    ...held("waiting"),
    action: { ...sharing, record: { kind: "note", text: sharing.words } },
  });

  expect(waiting?.first.text).toBe(
    "*Can The Lims know this?*\n\nCy asked.\n\n> Ana isn't free on the 9th.",
  );
  expect(waiting?.first.buttons.flat()).toHaveLength(2);
});

it("keeps a card about something long in one message with its buttons", () => {
  const notes = "word ".repeat(400).trim();
  const [asked, ...rest] = of({
    ...held("asked"),
    action: { ...sharing, record: { ...sharing.record, notes } },
  });

  expect(rest).toEqual([]);
  expect(asked?.first.text).toMatch(/…$/);
  expect(asked?.first.buttons.flat()).toHaveLength(3);
});
