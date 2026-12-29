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

const drawn = (...of: Parameters<typeof held>) =>
  letterMessages(letterFor("en", held(...of), undefined, false));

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
