import { expect, it } from "@effect/vitest";
import { DateTime } from "effect";

import { aboutWords } from "./attachments.ts";

const now = Date.UTC(2026, 11, 23, 10);
const back = Date.UTC(2026, 11, 24);
const eight = DateTime.formatUtc(DateTime.makeUnsafe(Date.UTC(2026, 11, 24, 8)), {
  hour: "numeric",
  minute: "2-digit",
});

it("says when a recording can be listened to again, in the reader's own time", () => {
  const note = (until?: number, at = now) =>
    aboutWords(
      {
        type: "file",
        hash: "a".repeat(64),
        mediaType: "audio/ogg",
        size: 1,
        recorded: true,
        transcript: { missing: "used-up", ...(until === undefined ? {} : { until }) },
      },
      false,
      { now: at, timeZone: "Asia/Singapore" },
    );

  expect(note(back)).toBe(`Can't listen until ${eight}`);
  expect(note(back, back)).toBe("Couldn't be listened to");
  expect(note()).toBe("Limit reached");
});
