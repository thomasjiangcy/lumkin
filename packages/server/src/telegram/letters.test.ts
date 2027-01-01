import { expect, it } from "@effect/vitest";

import type { Held as HeldSchema } from "@lumkin/api/held.ts";
import { pressedOnLetter } from "#external/buttons.ts";
import { letterFor } from "#external/letters.ts";
import { letterMessages } from "./letters.ts";

type Held = typeof HeldSchema.Type;

const id = "00000000-0000-4000-8000-000000000001";

type Email = Extract<Held["action"], { kind: "email" }>;

const email: Email = {
  kind: "email",
  account: "ana@example.com",
  to: ["cy@example.com"],
  cc: [],
  bcc: [],
  subject: "Dinner",
  text: "Hi Cy,\n\nIs 7pm <still> fine?\n\nAna",
  replyTo: null,
};

const letter = (
  state: Held["state"],
  action: Held["action"] = email,
  question: Held["question"] = null,
): Held => ({
  id,
  toolCallId: "call-1",
  action,
  state,
  goesAt: null,
  question,
  answer: null,
  problem: null,
  link: null,
  replacedBy: null,
  changedAt: 1_798_500_000_000,
});

const shown = (held: Held, before?: Held, showFrom = false) =>
  letterMessages(letterFor("en", held, before, showFrom)).map(({ card }) => card);

const buttons = (held: Held) =>
  shown(held)
    .at(-1)
    ?.reply_markup?.inline_keyboard.map((row) => row.map(({ text }) => text));

const body = "Hi Cy,\n\nIs 7pm &lt;still&gt; fine?\n\nAna";

it("shows all of an email, with Send and Discard", () => {
  expect(shown(letter("waiting"))).toEqual([
    {
      text: `To cy@example.com\n\n<b>Dinner</b>\n\n<blockquote>${body}</blockquote>`,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: {
        inline_keyboard: [
          [
            { text: "Discard", callback_data: `drop:${id}` },
            { text: "Send", callback_data: `send:${id}` },
          ],
        ],
      },
    },
  ]);
  const everyone = { ...email, cc: ["di@example.com"], bcc: ["bo@example.com"], subject: "" };

  expect(shown(letter("waiting", everyone), undefined, true)[0]?.text).toContain(
    "To cy@example.com\nCopy to di@example.com\nHidden copy to bo@example.com\nFrom ana@example.com\n\n<b>No subject</b>\n\n",
  );
});

it("says how far it is, and folds the email once it's over", () => {
  const ending = (state: Held["state"]) => shown(letter(state))[0]?.text.split("quote>").at(-1);
  const folds = (state: Held["state"]) =>
    shown(letter(state))[0]?.text.includes("<blockquote expandable>");

  expect(
    (["going", "sending", "done", "dropped", "failed", "unsure", "replaced"] as const).map(
      (state) => [state, ending(state)?.trim(), buttons(letter(state)), folds(state)],
    ),
  ).toEqual([
    ["going", "Sending…", [["Undo"]], false],
    ["sending", "Sending…", undefined, false],
    ["done", "Sent", undefined, true],
    ["dropped", "Not sent", undefined, true],
    ["failed", "It wasn't sent.", [["Discard", "Send again"]], false],
    ["unsure", "This may not have been sent", undefined, true],
    ["replaced", "Earlier version", undefined, true],
  ]);
});

const googles = {
  title: "Allow lumkin to use send_message for this recipient?",
  message: "To: cy@example.com\n\nSubject: Dinner",
  choices: [
    { value: "ALLOW_ONCE", label: "Allow once" },
    { value: "ALLOW_AUDIENCE_ALWAYS", label: "Always allow for this recipient" },
    { value: "ALLOW_TOOL_ALWAYS", label: "Always allow this tool" },
    { value: "DENY_ONCE", label: "Don't allow" },
  ],
};

it("asks for Gmail's OK in plain words, without repeating the email", () => {
  expect(shown(letter("asked", email, googles))[0]?.text).toBe(
    `To cy@example.com\n\n<b>Dinner</b>\n\n<blockquote>${body}</blockquote>\n\n<b>Gmail needs your OK to send this.</b>`,
  );
  expect(buttons(letter("asked", email, googles))).toEqual([
    ["Allow once"],
    ["Always allow for this person"],
    ["Always allow for anyone"],
    ["Don't allow"],
  ]);
  expect(buttons(letter("asked", { ...email, bcc: ["bo@example.com"] }, googles))?.[1]).toEqual([
    "Always allow for these people",
  ]);
});

it("asks Google's question in its words when a choice is new, on buttons Telegram takes", () => {
  const choices = ["ALLOW_ONCE", "ALLOW_TODAY", "ALLOW_TOOL_ALWAYS", "DENY_ONCE"];
  const asked = letter("asked", email, {
    title: "Allow <this>?",
    message: "**To** cy@example.com\n\n- Dinner",
    choices: choices.map((value) => ({ value, label: value.toLowerCase() })),
  });
  const [card] = shown(asked);
  const pressed = (card?.reply_markup?.inline_keyboard ?? [])
    .flat()
    .flatMap((button) => ("callback_data" in button ? [button.callback_data] : []));

  expect(card?.text).toMatch(
    /\n\n<b>Allow &lt;this&gt;\?<\/b>\n\n<b>To<\/b> cy@example\.com\n\n• Dinner$/,
  );
  expect(buttons(asked)).toEqual(choices.map((value) => [value.toLowerCase()]));
  expect(pressed.every((data) => Buffer.byteLength(data) <= 64)).toBe(true);
  expect(pressed.map(pressedOnLetter)).toEqual(
    choices.map((_, index) => ({ press: "answer", id, index, changedAt: asked.changedAt })),
  );
});

it("makes room for a question that repeats a long email", () => {
  const long = { ...email, text: "Long. ".repeat(450) };
  const [card, ...more] = shown(
    letter("asked", long, {
      title: "Allow this?",
      message: "Long. ".repeat(900),
      choices: [{ value: "ALLOW_TODAY", label: "Allow for today" }],
    }),
  );

  expect(more).toEqual([]);
  expect(card?.text.length).toBeLessThanOrEqual(4096);
  expect(card?.text).toMatch(/^<b>Allow this\?<\/b>\n\nLong\. [^]*…$/);
});

it("underlines what's new in a changed version, until it's on its way", () => {
  const before = letter("replaced");
  const changed = {
    ...email,
    to: ["cy@example.com", "di@example.com"],
    text: "Hi Cy,\n\nIs 8pm fine?\n\nAna",
  };

  expect(shown(letter("waiting", changed), before)[0]?.text).toBe(
    "<u>To cy@example.com, di@example.com</u>\n\n<b>Dinner</b>\n\n<blockquote>Hi Cy,\n\n<u>Is 8pm fine?</u>\n\nAna</blockquote>",
  );
  expect(shown(letter("going", changed), before)[0]?.text).not.toContain("<u>");
});

it("shows every word of a long email, in as many messages in every state", () => {
  const paragraphs = Array.from({ length: 40 }, (_, at) => `${at} ${"& more words ".repeat(20)}.`);
  const text = [...paragraphs, "x".repeat(9000)].join("\n\n");
  const long = { ...email, text };
  const messages = letterMessages(letterFor("en", letter("waiting", long), undefined, false));
  const words = (said: string) => said.replaceAll(/\s/g, "");

  expect(messages.length).toBeGreaterThan(3);
  expect(messages.every(({ card }) => card.text.length <= 4096)).toBe(true);
  expect(words(messages.map(({ instead }) => instead.text).join(""))).toBe(
    words(`To cy@example.com Dinner ${text}`),
  );
  expect(messages.map(({ card }) => card.reply_markup !== undefined)).toEqual(
    messages.map((_, index) => index === messages.length - 1),
  );
  for (const state of ["going", "done", "failed"] as const) {
    expect(shown(letter(state, long))).toHaveLength(messages.length);
  }
});

it("keeps a long changed email in the same messages once it's on its way", () => {
  for (let length = 2900; length < 3000; length += 1) {
    const saying = (time: string) => ({
      ...email,
      text: ["x".repeat(length), `Is ${time} fine?`, "Ana"].join("\n\n"),
    });
    const before = letter("replaced", saying("7pm"));
    const waiting = shown(letter("waiting", saying("8pm")), before);

    expect(waiting.map(({ text }) => text).join("")).toContain("<u>Is 8pm fine?</u>");
    expect(shown(letter("going", saying("8pm")), before)).toHaveLength(waiting.length);
  }
});

const event = {
  kind: "event",
  title: "Fertility <clinic>",
  place: "Shibuya",
  notes: "Bring the form.",
  starts: "2027-01-12T18:00",
  ends: "2027-01-12T19:00",
  timeZone: "Asia/Tokyo",
  abroad: false,
  nextDates: [],
  lastDate: null,
  goesOn: false,
  calendar: { id, name: "Family" },
} as const;
const sharing: Extract<Held["action"], { kind: "share" }> = {
  kind: "share",
  group: { threadId: id, name: "The Lims" },
  words: "Ana isn't free on the 12th.",
  why: "Cy asked.",
  from: [{ kind: "event", id, version: "1" }],
  record: event,
  until: null,
};
const labels = (held: Held) =>
  shown(held)
    .at(-1)
    ?.reply_markup?.inline_keyboard.map((row) => row.map(({ text }) => text));

it("shows the event itself before the owner always allows it", () => {
  const asked = letter("asked", sharing);

  expect(labels(letter("waiting", sharing))).toEqual([["Don't allow", "Allow"], ["Always allow"]]);
  expect(shown(asked)[0]?.text).toBe(
    "<b>Always share this with The Lims?</b>\nThey can see all of this, and any later changes.\n\n<blockquote><b>Fertility &lt;clinic&gt;</b>\nTuesday 12 January\n18:00 to 19:00\nShibuya\nOn the Family calendar\n\nBring the form.</blockquote>",
  );
  expect(labels(asked)).toEqual([["Back", "This event"], ["Whole calendar"]]);
  expect(labels(letter("asked", { ...sharing, record: { ...event, calendar: null } }))).toEqual([
    ["Back", "Always allow"],
  ]);
  expect(labels(letter("waiting", { ...sharing, record: null }))).toEqual([
    ["Don't allow", "Allow"],
  ]);
  expect(shown({ ...letter("done", sharing), answer: "calendar" })[0]?.text).toContain(
    "Whole calendar shared with The Lims",
  );
  expect(
    shown(asked)
      .at(-1)
      ?.reply_markup?.inline_keyboard.flat()
      .map((button) => pressedOnLetter("callback_data" in button ? button.callback_data : "")),
  ).toEqual(["back", "record", "calendar"].map((choice) => ({ press: "share", id, choice })));
  expect(pressedOnLetter(`share:${id}:everything`)).toBeNull();
});

it("asks once whether a group can know a note", () => {
  const note = letter("waiting", { ...sharing, record: { kind: "note", text: sharing.words } });

  expect(shown(note)[0]?.text).toBe(
    "<b>Can The Lims know this?</b>\n\nCy asked.\n\n<blockquote>Ana isn't free on the 12th.</blockquote>",
  );
  expect(labels(note)).toEqual([["Don't allow", "Allow"]]);
});

it("keeps a card about a long event in one message", () => {
  const long = {
    ...event,
    notes: Array.from({ length: 90 }, () => "word ".repeat(20)).join("\n\n"),
  };
  const [asked, ...more] = shown(letter("asked", { ...sharing, record: long }));

  expect(more).toEqual([]);
  expect(asked?.text.length).toBeLessThanOrEqual(4096);
  expect(asked?.text).toContain("…");
  expect(asked?.reply_markup).toBeDefined();
});

it("shows an invitation, with its weekday and everyone it goes to", () => {
  const invitation: Held["action"] = {
    kind: "invitation",
    account: "ana@example.com",
    calendarId: id,
    event: null,
    title: "Dinner",
    place: "At <home>",
    notes: "Bring nothing.",
    starts: "2027-01-09T19:00",
    ends: "2027-01-09T22:00",
    timeZone: "Asia/Tokyo",
    abroad: false,
    repeats: null,
    nextDates: [],
    lastDate: null,
    goesOn: false,
    busy: true,
    visibility: "default",
    videoCall: false,
    guests: [
      { name: "Maya", email: "maya@example.com" },
      { name: "", email: "tom@example.com" },
    ],
    alsoTold: [{ name: "Bo", email: "bo@example.com" }],
  };
  const waiting = letter("waiting", invitation);
  const later = letter("waiting", { ...invitation, ends: "2027-01-09T23:00" });

  expect(shown(waiting)[0]?.text).toBe(
    "<b>Dinner</b>\nSaturday 9 January\n19:00 to 22:00\nAt &lt;home&gt;\n\nMaya, maya@example.com\ntom@example.com\n\nBo will be told too\n\n<blockquote>Bring nothing.</blockquote>",
  );
  expect(buttons(waiting)).toEqual([["Discard", "Invite"]]);
  expect(shown(later, waiting)[0]?.text).toContain("\n<u>19:00 to 23:00</u>\n");
  expect(shown(letter("going", invitation))[0]?.text).toMatch(/\n\nInviting…$/);
  expect(shown(letter("done", invitation))[0]?.text).toMatch(/\n\nInvited$/);
  expect(shown(letter("dropped", invitation))[0]?.text).toMatch(/\n\nNobody was invited$/);
});
