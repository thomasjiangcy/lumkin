import { describe, expect, it } from "@effect/vitest";

import type { Held as HeldSchema } from "@lumkin/api/held.ts";
import { foldedWords } from "./src/cards.ts";
import { linesOf, written } from "./src/emails.ts";
import { en } from "./src/en.ts";

type Held = typeof HeldSchema.Type;

const email: Extract<Held["action"], { kind: "email" }> = {
  kind: "email",
  account: "ana@example.com",
  to: ["cy@example.com"],
  cc: [],
  bcc: [],
  subject: "Dinner",
  text: "Hi",
  replyTo: null,
};
const ended = (state: Held["state"], action = email) =>
  foldedWords(en, { state, action, answer: null });

const shown = (text: string, before: string | null) => {
  const { paragraphs, littleChanged } = written(text, before);
  const marked = paragraphs.flatMap(({ pieces }) =>
    pieces.flatMap((piece) => (piece.changed ? [piece.text] : [])),
  );

  expect(paragraphs.map(({ pieces }) => pieces.map((piece) => piece.text).join(""))).toEqual(
    written(text, null).paragraphs.map(({ pieces }) => pieces.map((piece) => piece.text).join("")),
  );
  return {
    littleChanged,
    marked,
    changed: paragraphs.flatMap(({ changed }, index) => (changed ? [index] : [])),
  };
};

describe("written", () => {
  it("keeps every paragraph and line as it was written", () => {
    const { paragraphs, littleChanged } = written(
      "Hi Cy,\r\n\r\nSee you.\n \n\nThanks,\nAna\n",
      null,
    );

    expect(littleChanged).toBe(false);
    expect(paragraphs.map(({ pieces }) => pieces)).toEqual([
      [{ text: "Hi Cy,", changed: false }],
      [{ text: "See you.", changed: false }],
      [{ text: "Thanks,\nAna\n", changed: false }],
    ]);
  });

  it("marks only the sentences that are new", () => {
    expect(
      shown(
        "Hi,\n\nIt broke. Could you come on Friday? Thanks.\n\nAna",
        "Hi,\n\nIt broke. Could you come? Thanks.\n\nAna",
      ),
    ).toEqual({ littleChanged: true, marked: ["Could you come on Friday?"], changed: [1] });
  });

  it("marks the whole paragraph when a sentence went", () => {
    expect(shown("Hi,\n\nIt broke.\n\nAna", "Hi,\n\nIt broke. Twice.\n\nAna")).toEqual({
      littleChanged: true,
      marked: ["It broke."],
      changed: [1],
    });
  });

  it("marks a paragraph that was added", () => {
    expect(shown("Hi,\n\nOne.\n\nTwo.\n\nAna", "Hi,\n\nOne.\n\nAna")).toEqual({
      littleChanged: true,
      marked: ["Two."],
      changed: [2],
    });
  });

  it("doesn't call it a little when a paragraph went, most of it changed, or none did", () => {
    const nothing = { littleChanged: false, marked: [], changed: [] };

    expect(shown("Hi,\n\nOne.\n\nAna", "Hi,\n\nOne.\n\nTwo.\n\nAna")).toEqual(nothing);
    expect(shown("Hey,\n\n1.\n\n2.\n\nBye", "Hi,\n\nOne.\n\nTwo.\n\nAna")).toEqual(nothing);
    expect(shown("Hey", "Hi")).toEqual(nothing);
    expect(shown("Hi,\n\nAna", "Hi,\n\nAna")).toEqual(nothing);
  });
});

it("says everyone it goes to, and marks who's new", () => {
  const more = { ...email, to: ["cy@example.com", "di@example.com"], bcc: ["bo@example.com"] };

  expect(linesOf(en, more, email, true)).toEqual([
    { text: "To cy@example.com, di@example.com", changed: true },
    { text: "Hidden copy to bo@example.com", changed: true },
    { text: "From ana@example.com", changed: false },
  ]);
  expect(linesOf(en, email, null, false)).toEqual([{ text: "To cy@example.com", changed: false }]);
});

it("says how it ended in one line", () => {
  const several = { ...email, cc: ["di@example.com"], bcc: ["bo@example.com"] };

  expect(ended("done")).toBe("Sent to cy@example.com");
  expect(ended("done", several)).toBe("Sent to cy@example.com and 2 others");
  expect(ended("dropped")).toBe("Not sent");
  expect(ended("replaced")).toBe("Earlier version");
  expect(ended("unsure")).toBe("This may not have been sent");
});
