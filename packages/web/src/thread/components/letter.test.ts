import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import type { Held } from "#domain/held.ts";
import { uuid } from "#workbench/uuid.ts";
import { AnswerLetter, LetterMessage, LetterNoDeps, PressLetter } from "./letter.ts";
import { Folds } from "./long-words.ts";

const id = uuid(1);
const email = {
  kind: "email",
  account: "ana@example.com",
  to: ["cy@example.com"],
  cc: [],
  bcc: [],
  subject: "Dinner",
  text: "Hi Cy,\n\nDinner at seven?\n\nAna",
  replyTo: null,
} as const;
const held: Held = {
  id,
  toolCallId: "call-1",
  action: email,
  state: "waiting",
  goesAt: null,
  question: null,
  answer: null,
  problem: null,
  link: null,
  replacedBy: null,
  changedAt: 1,
};
const props = { held, before: null, showFrom: false };
const later = (state: Held["state"], changedAt: number) => ({
  ...props,
  held: { ...held, state, changedAt },
});

const button = (name: string) => HtmlLocator.role("button", { name });
const status = HtmlLocator.role("status");

it.live("sends what the letter says, with time to undo, then folds it away", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(LetterNoDeps, props);

    scene
      .expectMount(Folds())
      .expect(HtmlLocator.role("article", { name: "Dinner" }))
      .toHaveCount(1)
      .expect(Locator.text("To cy@example.com"))
      .toHaveCount(1)
      .click(button("Send"))
      .expectExact(PressLetter.make({ id, press: "approve" }))
      .expect(button("Sending…"))
      .toBeDisabled()
      .expect(button("Discard"))
      .toBeDisabled()
      .resolve(PressLetter, LetterMessage.Finished({ done: true }))
      .expect(button("Sending…"))
      .toBeDisabled()
      .props(later("going", 2))
      .expect(status)
      .toHaveText("Sending…")
      .click(button("Undo"))
      .expectExact(PressLetter.make({ id, press: "undo" }))
      .resolve(PressLetter, LetterMessage.Finished({ done: true }))
      .props(later("waiting", 3))
      .expect(button("Send"))
      .toHaveAttribute("disabled", false)
      .props(later("sending", 4))
      .expect(button("Undo"))
      .toBeAbsent()
      .props(later("done", 5))
      .expect(status)
      .toHaveText("Sent")
      .subscription("Postmark", LetterMessage.Postmarked())
      .expect(button("Sent to cy@example.com"))
      .toHaveAttribute("aria-expanded", "false")
      .click(button("Sent to cy@example.com"))
      .expect(button("Sent"))
      .toHaveAttribute("aria-expanded", "true");
  }),
);

it.live("says when a press didn't go through, and takes another", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(LetterNoDeps, props);

    scene
      .expectMount(Folds())
      .click(button("Discard"))
      .expectExact(PressLetter.make({ id, press: "discard" }))
      .resolve(PressLetter, LetterMessage.Finished({ done: false }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText("That didn't go through. Check your connection, and try again.")
      .click(button("Send"))
      .expectExact(PressLetter.make({ id, press: "approve" }))
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent()
      .resolve(PressLetter, LetterMessage.Finished({ done: true }));
  }),
);

it.live("asks for Gmail's OK in plain words, without repeating the email", () =>
  Effect.gen(function* () {
    const question = {
      title: "Allow lumkin to use send_message for this recipient?",
      message: "To: cy@example.com",
      choices: [
        { value: "ALLOW_ONCE", label: "Allow once" },
        { value: "ALLOW_AUDIENCE_ALWAYS", label: "Always allow for this recipient" },
        { value: "ALLOW_TOOL_ALWAYS", label: "Always allow this tool" },
        { value: "DENY_ONCE", label: "Don't allow" },
      ],
    };
    const scene = yield* HtmlScene.make(LetterNoDeps, {
      ...props,
      held: { ...held, state: "asked", question },
    });

    scene
      .expectMount(Folds())
      .expect(HtmlLocator.role("group"))
      .toHaveText(
        /^Gmail needs your OK to send this\.\s*Allow once\s*Always allow for this person\s*Always allow for anyone\s*Don't allow$/,
      )
      .click(button("Always allow for this person"))
      .expectExact(AnswerLetter.make({ id, choice: "ALLOW_AUDIENCE_ALWAYS" }))
      .resolve(AnswerLetter, LetterMessage.Finished({ done: true }));
  }),
);

it.live("puts the email service's own question word for word when a choice is new", () =>
  Effect.gen(function* () {
    const question = {
      title: "Let Lumkin send this?",
      message: "**To** cy@example.com",
      choices: [
        { value: "ONCE", label: "Allow once" },
        { value: "NO", label: "Don't allow" },
      ],
    };
    const scene = yield* HtmlScene.make(LetterNoDeps, {
      ...props,
      held: { ...held, state: "asked", question },
    });

    scene
      .expectMount(Folds())
      .expect(HtmlLocator.role("group"))
      .toHaveText(/^Let Lumkin send this\?\s*To cy@example\.com/)
      .expect(HtmlLocator.role("link"))
      .toBeAbsent()
      .expect(button("Send"))
      .toBeAbsent()
      .click(button("Allow once"))
      .expectExact(AnswerLetter.make({ id, choice: "ONCE" }))
      .expect(button("Don't allow"))
      .toBeDisabled()
      .resolve(AnswerLetter, LetterMessage.Finished({ done: true }));
  }),
);

it.live("shows just what changed in a long one, and the rest when asked", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(LetterNoDeps, {
      ...props,
      held: {
        ...held,
        action: { ...email, text: email.text.replace("seven", "eight") },
      },
      before: held,
    });
    const same = Locator.text("Everything else is the same.");

    scene
      .expect(same)
      .toBeAbsent()
      .mounted(Folds, true)
      .expect(same)
      .toHaveCount(1)
      .mounted(Folds, false)
      .expect(same)
      .toHaveCount(1)
      .click(button("Show all"))
      .expect(same)
      .toBeAbsent()
      .click(button("Show less"))
      .expect(same)
      .toHaveCount(1);
  }),
);

it.live(
  "shows an invitation with its weekday, place and guests, and folds it to who was invited",
  () =>
    Effect.gen(function* () {
      const invitation: Held = {
        ...held,
        action: {
          kind: "invitation",
          account: "ana@example.com",
          calendarId: uuid(2),
          event: null,
          title: "Dinner",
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
          visibility: "default",
          videoCall: false,
          guests: [
            { name: "Maya", email: "maya@example.com" },
            { name: "", email: "tom@example.com" },
          ],
          alsoTold: [],
        },
        changedAt: Date.UTC(2026, 11, 29),
      };
      const scene = yield* HtmlScene.make(LetterNoDeps, { ...props, held: invitation });

      scene
        .expect(HtmlLocator.role("article", { name: "Dinner" }))
        .toHaveCount(1)
        .expect(Locator.text("Saturday"))
        .toHaveCount(1)
        .expect(Locator.text("At home"))
        .toHaveCount(1)
        .expect(HtmlLocator.role("listitem"))
        .toHaveCount(2)
        .click(button("Invite"))
        .expectExact(PressLetter.make({ id, press: "approve" }))
        .expect(button("Inviting…"))
        .toBeDisabled()
        .resolve(PressLetter, LetterMessage.Finished({ done: true }))
        .props({ ...props, held: { ...invitation, state: "done", changedAt: 5 } })
        .expect(status)
        .toHaveText("Invited")
        .subscription("Postmark", LetterMessage.Postmarked())
        .expect(button("Invited Maya and tom@example.com"))
        .toHaveAttribute("aria-expanded", "false");
    }),
);

const share = {
  kind: "share",
  group: { threadId: uuid(2), name: "The Lims" },
  words: "Ana isn't free on Friday.",
  why: "Cy asked who can make dinner.",
  from: [{ kind: "event", id: uuid(3), version: "" }],
  record: {
    kind: "event",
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
    calendar: { id: uuid(4), name: "Family" },
  },
  until: null,
} as const;

it.live("asks to share exactly the words it shows, and with whom", () =>
  Effect.gen(function* () {
    const shared = (state: Held["state"]) => ({
      ...props,
      held: { ...held, action: share, state },
    });
    const scene = yield* HtmlScene.make(LetterNoDeps, shared("waiting"));

    scene
      .expect(HtmlLocator.role("article", { name: "Share with The Lims?" }))
      .toHaveCount(1)
      .expect(Locator.text(share.words))
      .toHaveCount(1)
      .expect(Locator.text(share.why))
      .toHaveCount(1)
      .click(button("Allow"))
      .expectExact(PressLetter.make({ id, press: "approve" }))
      .resolve(PressLetter, LetterMessage.Finished({ done: true }));

    for (const [state, line] of [
      ["done", "Shared with The Lims"],
      ["dropped", "Not shared"],
      ["outdated", "Out of date, not shared"],
    ] as const) {
      const over = yield* HtmlScene.make(LetterNoDeps, shared(state));

      over.expect(button(line)).toHaveCount(1).expect(button("Allow")).toHaveCount(0);
    }
  }),
);

it.live("asks once whether a group can know a note", () =>
  Effect.gen(function* () {
    const at = (state: Held["state"]) => ({
      ...props,
      held: {
        ...held,
        action: { ...share, record: { kind: "note" as const, text: share.words } },
        state,
      },
    });
    const scene = yield* HtmlScene.make(LetterNoDeps, at("waiting"));

    scene
      .expect(HtmlLocator.role("article", { name: "Can The Lims know this?" }))
      .toHaveCount(1)
      .expect(Locator.text(share.words))
      .toHaveCount(1)
      .expect(button("Always allow"))
      .toHaveCount(0)
      .click(button("Allow"))
      .expectExact(PressLetter.make({ id, press: "approve" }))
      .resolve(PressLetter, LetterMessage.Finished({ done: true }));

    const over = yield* HtmlScene.make(LetterNoDeps, at("done"));

    over.expect(button("Shared with The Lims")).toHaveCount(1);
  }),
);

it.live("shows the event itself before the owner always allows it", () =>
  Effect.gen(function* () {
    const at = (state: Held["state"], changedAt: number, answer: string | null = null) => ({
      ...props,
      held: { ...held, action: share, state, changedAt, answer },
    });
    const scene = yield* HtmlScene.make(LetterNoDeps, at("waiting", 1));

    scene
      .expect(Locator.text(share.record.title))
      .toHaveCount(0)
      .click(button("Always allow"))
      .expectExact(AnswerLetter.make({ id, choice: "always" }))
      .resolve(AnswerLetter, LetterMessage.Finished({ done: true }))
      .props(at("asked", 2))
      .expect(HtmlLocator.role("article", { name: "Always share this with The Lims?" }))
      .toHaveCount(1)
      .expect(Locator.text(share.record.title))
      .toHaveCount(1)
      .expect(Locator.text("On the Family calendar"))
      .toHaveCount(1)
      .expect(button("Allow"))
      .toHaveCount(0)
      .click(button("Whole calendar"))
      .expectExact(AnswerLetter.make({ id, choice: "calendar" }))
      .resolve(AnswerLetter, LetterMessage.Finished({ done: false }))
      .click(button("Back"))
      .expectExact(AnswerLetter.make({ id, choice: "back" }))
      .resolve(AnswerLetter, LetterMessage.Finished({ done: false }))
      .click(button("This event"))
      .expectExact(AnswerLetter.make({ id, choice: "record" }))
      .resolve(AnswerLetter, LetterMessage.Finished({ done: true }))
      .props(at("going", 3, "record"))
      .expect(button("Undo"))
      .toHaveCount(0);

    for (const [answer, line] of [
      ["record", "Always shared with The Lims"],
      ["calendar", "Whole calendar shared with The Lims"],
    ] as const) {
      const over = yield* HtmlScene.make(LetterNoDeps, at("done", 1, answer));

      over.expect(button(line)).toHaveCount(1);
    }
    const fromEmail = yield* HtmlScene.make(LetterNoDeps, {
      ...props,
      held: { ...held, action: { ...share, record: null } },
    });

    fromEmail.expect(button("Always allow")).toHaveCount(0);
  }),
);
