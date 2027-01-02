import { Case } from "@effect/ui/testing";
import { uuid } from "#workbench/uuid.ts";

import { ConfirmAskNoDeps } from "./confirm-ask.ts";

const ask = { id: "ask-call-confirm", thread: "main" as const, toolCallId: "call-confirm" };
const props = {
  ...ask,
  asked: { kind: "switch-model" as const, to: { provider: "openai_api" as const, name: null } },
};
const google = { kind: "google" as const, account: "ana@example.com", usedByOthers: false };

const model = { accepting: false, accepted: false, declining: false, failed: false };

const modelOf = (
  provider: "claude_plan" | "chatgpt_plan" | "openai_api" | "google_api",
  inUse: boolean,
  next: "claude_plan" | null,
  images: { imagesFrom?: "google_api" | null } = {},
) => ({
  props: {
    ...ask,
    asked: {
      kind: "disconnect" as const,
      from: { kind: "model" as const, provider, inUse, next, ...images },
    },
  },
  model,
});

const share = (
  what:
    | {
        kind: "calendar";
        name: string;
        level: "busy" | "details" | "edit";
        newEventsHere: boolean;
      }
    | { kind: "nook"; name: string; level: "see" | "use" | "change" },
  who: { kind: "group" | "person"; name: string } = { kind: "group", name: "Weekend trip" },
) => ({
  props: {
    ...ask,
    asked: {
      kind: "share" as const,
      what: { ...what, id: uuid(2) },
      with: { ...who, id: uuid(3) },
    },
  },
  model,
});

const from = (
  account:
    | typeof google
    | { kind: "search"; withKey: boolean }
    | { kind: "browser" }
    | { kind: "transcription"; keyFor: "cloudflare_workers_ai" | null }
    | { kind: "telegram"; account: string; ends: "pairing" | "bot" | "everyone" }
    | { kind: "machine"; id: string; name: string },
) => ({
  ...ask,
  asked: { kind: "disconnect" as const, from: account },
});

export const ConfirmAskCases = Case.make(ConfirmAskNoDeps, {
  provider: { props, model },
  name: {
    props: {
      ...ask,
      asked: {
        kind: "switch-model",
        to: { provider: "claude_plan", name: "claude-sonnet-5-5" },
      },
    },
    model,
  },
  switching: { props, model: { ...model, accepting: true } },
  failed: { props, model: { ...model, failed: true } },
  switched: { props, model: { ...model, accepted: true } },
  "share-when-busy": share({
    kind: "calendar",
    name: "Family",
    level: "busy",
    newEventsHere: false,
  }),
  "share-calendar": share({
    kind: "calendar",
    name: "Family",
    level: "details",
    newEventsHere: false,
  }),
  "share-calendar-to-edit": share({
    kind: "calendar",
    name: "Family",
    level: "edit",
    newEventsHere: true,
  }),
  "share-nook": share({ kind: "nook", name: "Shopping list", level: "use" }),
  "share-nook-with-person": share(
    { kind: "nook", name: "Shopping list", level: "change" },
    { kind: "person", name: "Ana" },
  ),
  "disconnect-google": { props: from(google), model },
  "disconnect-shared-google": { props: from({ ...google, usedByOthers: true }), model },
  disconnecting: { props: from(google), model: { ...model, accepting: true } },
  "disconnect-failed": { props: from(google), model: { ...model, failed: true } },
  disconnected: { props: from(google), model: { ...model, accepted: true } },
  "remove-machine": { props: from({ kind: "machine", id: uuid(1), name: "optiplex" }), model },
  "removed-machine": {
    props: from({ kind: "machine", id: uuid(1), name: "optiplex" }),
    model: { ...model, accepted: true },
  },
  "disconnect-model-in-use": modelOf("chatgpt_plan", true, "claude_plan"),
  "disconnect-images": modelOf("google_api", false, "claude_plan", { imagesFrom: null }),
  "disconnect-only-model": modelOf("claude_plan", true, null),
  "disconnect-unused-key": modelOf("openai_api", false, "claude_plan"),
  "turn-off-transcription": { props: from({ kind: "transcription", keyFor: null }), model },
  "turn-off-transcription-with-key": {
    props: from({ kind: "transcription", keyFor: "cloudflare_workers_ai" }),
    model,
  },
  "turned-off-transcription": {
    props: from({ kind: "transcription", keyFor: null }),
    model: { ...model, accepted: true },
  },
  "disconnect-search": { props: from({ kind: "search", withKey: true }), model },
  "disconnect-kernel": { props: from({ kind: "browser" }), model },
  "disconnect-telegram": {
    props: from({ kind: "telegram", account: "lumkin_home_bot", ends: "bot" }),
    model,
  },
  "disconnect-telegram-for-everyone": {
    props: from({ kind: "telegram", account: "lumkin_home_bot", ends: "everyone" }),
    model,
  },
  "disconnect-own-telegram": {
    props: from({ kind: "telegram", account: "lumkin_home_bot", ends: "pairing" }),
    model,
  },
});
