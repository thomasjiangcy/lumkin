import { expect, it } from "vitest";

import { connectedResult } from "./connector.ts";
import {
  calendarPermissions,
  documentPermissions,
  emailPermissions,
  everything,
} from "./permissions.ts";

const granted = (...names: ReadonlyArray<string>) =>
  names.map((name) => `https://www.googleapis.com/auth/${name}`);

it("reads what's allowed from what Google granted", () => {
  expect(emailPermissions([])).toEqual([]);
  expect(emailPermissions(granted("gmail.readonly"))).toEqual(["read_email"]);
  expect(emailPermissions(granted("gmail.compose"))).toEqual(["write_drafts"]);
  expect(emailPermissions(granted("gmail.modify"))).toEqual([
    "read_email",
    "write_drafts",
    "organize_email",
  ]);
  expect(calendarPermissions(granted("calendar.events.readonly"))).toEqual([]);
  expect(
    calendarPermissions(granted("calendar.calendarlist.readonly", "calendar.events.readonly")),
  ).toEqual(["read_calendars"]);
  expect(calendarPermissions(granted("calendar.calendarlist.readonly", "calendar.events"))).toEqual(
    ["read_calendars", "change_events"],
  );
  expect(documentPermissions(granted("gmail.readonly"))).toEqual([]);
  expect(documentPermissions(granted("drive.readonly"))).toEqual(["read_files"]);
});

it("tells the model what the owner allowed, and what they left out", () => {
  expect(
    connectedResult("ana@example.com", [...everything, ...granted("drive.readonly")]),
  ).not.toContain("haven't let you");
  expect(
    connectedResult(
      "ana@example.com",
      granted("calendar.calendarlist.readonly", "calendar.events.readonly"),
    ),
  ).toBe(
    "The owner connected ana@example.com, and lets you: read calendars. They haven't let you: read email, write drafts, archive email and mark it as read, change events, read files. Ask with settings__request_permission once a task needs one of these. Its calendars are with the calendar tools, its files with the documents tools, and its email with the email tools for scripts.",
  );
});
