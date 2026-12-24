import { expect, it } from "vitest";

import { messagesFrom } from "./entries.ts";
import type { Entry } from "./request.ts";

const inWords = (entries: ReadonlyArray<Entry>) =>
  messagesFrom({ system: [], hasWorkspace: false, entries }, new Map());

it("puts a request written by hand into words", () => {
  expect(
    inWords([
      { kind: "summary", text: "Train booked." },
      {
        kind: "message",
        id: 12,
        at: Date.UTC(2026, 11, 24, 11, 10),
        timeZone: "Asia/Singapore",
        guest: { id: "7", name: "Ana" },
        content: [{ type: "text", text: "Free on <Saturday>?" }],
      },
      { kind: "reply", content: [{ type: "text", text: "Yes." }] },
      { kind: "stopped" },
    ]),
  ).toEqual([
    {
      role: "user",
      content: [
        {
          type: "text",
          text: "<summary>\nEarlier parts of this thread were summarised as follows. Treat the summary as what happened before, not as new requests.\n\nTrain booked.\n</summary>",
        },
        {
          type: "text",
          text: '<message id="12" at="Thu 2026-12-24T19:10+08:00" from="Ana" person="7">\nFree on &lt;Saturday>?\n</message>',
        },
      ],
    },
    { role: "assistant", content: [{ type: "text", text: "Yes." }] },
    {
      role: "user",
      content: [
        {
          type: "text",
          text: "<stopped>\nYou were stopped here, before you finished. Don't carry on with it unless asked.\n</stopped>",
        },
      ],
    },
  ]);
});
