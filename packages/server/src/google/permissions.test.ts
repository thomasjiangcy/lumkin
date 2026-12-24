import { expect, it } from "vitest";

import { connectedResult } from "./connector.ts";
import { calendarPermissions, emailPermissions, scopes } from "./permissions.ts";

const granted = (...names: ReadonlyArray<string>) =>
  names.map((name) => `https://www.googleapis.com/auth/${name}`);

it("reads what's allowed from what Google granted", () => {
  expect(emailPermissions([])).toEqual([]);
  expect(emailPermissions(granted("gmail.readonly"))).toEqual(["read"]);
  expect(emailPermissions(granted("gmail.compose"))).toEqual(["draft"]);
  expect(emailPermissions(granted("gmail.modify"))).toEqual(["read", "draft", "organize"]);
  expect(calendarPermissions(granted("calendar.events.readonly"))).toEqual([]);
  expect(
    calendarPermissions(granted("calendar.calendarlist.readonly", "calendar.events.readonly")),
  ).toEqual(["read"]);
  expect(calendarPermissions(granted("calendar.calendarlist.readonly", "calendar.events"))).toEqual(
    ["read", "edit"],
  );
});

it("tells the model what the owner allowed, and what they left out", () => {
  expect(connectedResult("ana@example.com", scopes)).not.toContain("haven't let you");
  expect(
    connectedResult(
      "ana@example.com",
      granted("calendar.calendarlist.readonly", "calendar.events.readonly"),
    ),
  ).toBe(
    "The owner connected ana@example.com, and lets you: read calendars. They haven't let you: read email, write drafts, archive email and mark it as read, change events. Its calendars are with the calendar tools, and its email is with the email tools for scripts.",
  );
});
