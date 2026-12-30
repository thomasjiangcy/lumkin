import { expect, it } from "@effect/vitest";

import { pressedOnAsk, pressedOnLetter } from "./buttons.ts";

const id = "00000000-0000-4000-8000-000000000001";

it("reads which button was pressed for which ask", () => {
  expect(pressedOnAsk("no:4")).toEqual({ answer: "decline", askId: "4" });
  expect(pressedOnAsk("switch:5")).toEqual({ answer: "switch", askId: "5" });
  expect(pressedOnAsk("allow:6")).toEqual({ answer: "allow", askId: "6" });
  expect(pressedOnAsk("search:7")).toBeNull();
  expect(pressedOnAsk("disconnect:9")).toEqual({ answer: "disconnect", askId: "9" });
  expect(pressedOnAsk("constructor:9")).toBeNull();
  expect(pressedOnAsk("switch:")).toBeNull();
  expect(pressedOnAsk(undefined)).toBeNull();
});

it("knows its own buttons from the others", () => {
  expect(["send", "undo", "drop"].map((press) => pressedOnLetter(`${press}:${id}`))).toEqual(
    ["approve", "undo", "discard"].map((press) => ({ press, id })),
  );
  expect(["no:4", "stop:4", "switch:4", "say:4", undefined].map(pressedOnLetter)).toEqual(
    Array.from({ length: 5 }, () => null),
  );
});
