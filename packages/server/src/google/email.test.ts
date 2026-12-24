import { expect, it } from "vitest";

import { toQuery } from "./email.ts";

it("writes a search the way Gmail reads one", () => {
  expect(toQuery({})).toBe("");
  expect(toQuery({ from: "bo@example.com", to: "Ana Lim" })).toBe(
    "from:bo@example.com to:(Ana Lim)",
  );
  expect(toQuery({ subject: "year-end papers", text: 'rent "due on Monday" v2.1' })).toBe(
    'subject:("year-end" papers) rent "due on Monday" "v2.1"',
  );
  expect(toQuery({ since: 1_782_000_000_000, until: 1_782_086_400_000 })).toBe(
    "after:1782000000 before:1782086400",
  );
  expect(toQuery({ unread: true, inInbox: true, hasAttachments: true })).toBe(
    "is:unread in:inbox has:attachment",
  );
  expect(toQuery({ unread: false, inInbox: false, hasAttachments: false })).toBe(
    "is:read -in:inbox -has:attachment",
  );
});

it("searches for words that look like Gmail's own filters as words", () => {
  expect(toQuery({ text: "from:bo in:trash -rent" })).toBe('"from:bo" "in:trash" "-rent"');
});
