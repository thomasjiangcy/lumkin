import { Case } from "@effect/ui/testing";

import { uuid } from "#workbench/uuid.ts";
import { PermissionAskNoDeps } from "./permission-ask.ts";

const props = {
  id: "ask-call-permission",
  thread: "main" as const,
  toolCallId: "call-permission",
  askId: uuid(7),
  asked: {
    service: "google" as const,
    account: "ana@example.com",
    permission: "write_drafts" as const,
  },
  problem: null,
};
const model = { openedAfter: null, declining: false, failed: false };

const asking = (
  permission: "read_email" | "organize_email" | "read_calendars" | "change_events" | "read_files",
) => ({
  props: { ...props, asked: { ...props.asked, permission } },
  model,
});

export const PermissionAskCases = Case.make(PermissionAskNoDeps, {
  "write-drafts": { props, model },
  "organize-email": asking("organize_email"),
  "change-events": asking("change_events"),
  "read-email": asking("read_email"),
  "read-calendars": asking("read_calendars"),
  "read-files": asking("read_files"),
  opened: { props, model: { ...model, openedAfter: 0 } },
  "not-allowed": { props: { ...props, problem: { at: 1, why: "not-allowed" } }, model },
  "other-account": {
    props: { ...props, problem: { at: 1, why: "other-account", account: "ben@example.com" } },
    model,
  },
  "left-out": { props: { ...props, problem: { at: 1, why: "left-out" } }, model },
  "opened-again": {
    props: { ...props, problem: { at: 1, why: "not-allowed" } },
    model: { ...model, openedAfter: 1 },
  },
  declining: { props, model: { ...model, declining: true } },
  failed: { props, model: { ...model, failed: true } },
});
