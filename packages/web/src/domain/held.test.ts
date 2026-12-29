import { expect, it } from "@effect/vitest";

import { uuid } from "#workbench/uuid.ts";
import { type Held, latestHeld } from "./held.ts";

const email: Held["action"] = {
  kind: "email",
  account: "ana@example.com",
  to: ["cy@example.com"],
  cc: [],
  bcc: [],
  subject: "Dinner",
  text: "Hi",
  replyTo: null,
};
const held = (state: Held["state"], changedAt = 1): Held => ({
  id: uuid(1),
  toolCallId: "call-1",
  action: email,
  state,
  goesAt: null,
  question: null,
  answer: null,
  problem: null,
  link: null,
  replacedBy: null,
  changedAt,
});

it("keeps the newest of each, whichever read it came from", () => {
  const other = { ...held("waiting"), id: uuid(2) };

  expect(latestHeld([held("done", 3)], [held("going", 2), other])).toEqual([
    held("done", 3),
    other,
  ]);
  expect(latestHeld([held("going", 2)], [held("done", 3)])).toEqual([held("done", 3)]);
});
