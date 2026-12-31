import { Case } from "@effect/ui/testing";
import { Layer, Stream } from "effect";

import type { Ask } from "@lumkin/api";
import { statuses } from "#workbench/statuses.ts";
import { ReadAsk } from "#queries/read-ask.ts";
import { uuid } from "#workbench/uuid.ts";
import { AskPageNoDeps } from "./ask-page.ts";

const props = { id: uuid(7), origin: "https://lumkin.example", cloudflare: false, inApp: false };
const inApp = { ...props, inApp: true };

const showing = (ask: typeof Ask.Type | null) =>
  Layer.merge(
    ReadAsk.toLayer(() =>
      Stream.concat(Stream.make(ask === null ? null : { thread: uuid(3), ask }), Stream.never),
    ),
    statuses(),
  );

export const AskPageCases = Case.make(AskPageNoDeps, {
  transcription: {
    props,
    layer: showing({ id: uuid(7), toolCallId: "call_1", kind: "transcription" }),
  },
  search: { props, layer: showing({ id: uuid(7), toolCallId: "call_1", kind: "search" }) },
  google: {
    props,
    layer: showing({
      id: uuid(7),
      toolCallId: "call_1",
      kind: "google",
    }),
  },
  model: { props, layer: showing({ id: uuid(7), toolCallId: "call_1", kind: "model" }) },
  switch: {
    props,
    layer: showing({
      id: uuid(7),
      toolCallId: "call_1",
      kind: "switch-model",
      to: { provider: "claude_plan", name: null },
    }),
  },
  telegram: {
    props,
    layer: showing({ id: uuid(7), toolCallId: "call_1", kind: "telegram" }),
  },
  "large-files": {
    props,
    layer: showing({ id: uuid(7), toolCallId: "call_1", kind: "large-files" }),
  },
  notifications: {
    props,
    layer: showing({ id: uuid(7), toolCallId: "call_1", kind: "notifications" }),
  },
  files: { props, layer: showing({ id: uuid(7), toolCallId: "call_1", kind: "files" }) },
  backups: { props, layer: showing({ id: uuid(7), toolCallId: "call_1", kind: "backups" }) },
  done: {
    props,
    model: {
      last: { thread: uuid(3), ask: { id: uuid(7), toolCallId: "call_1", kind: "search" } },
    },
    layer: showing(null),
  },
  ...Object.fromEntries(
    (
      [
        ["model", { id: uuid(7), toolCallId: "call_1", kind: "model" }],
        ["google", { id: uuid(7), toolCallId: "call_1", kind: "google" }],
        [
          "permission",
          {
            id: uuid(7),
            toolCallId: "call_1",
            kind: "permission",
            service: "google",
            account: "ana@example.com",
            permission: "write_drafts",
          },
        ],
        [
          "google-drive",
          {
            id: uuid(7),
            toolCallId: "call_1",
            kind: "google-drive",
            page: "https://console.cloud.google.com/flows/enableapi?apiid=drive.googleapis.com",
          },
        ],
        ["telegram", { id: uuid(7), toolCallId: "call_1", kind: "telegram" }],
        ["transcription", { id: uuid(7), toolCallId: "call_1", kind: "transcription" }],
        ["search", { id: uuid(7), toolCallId: "call_1", kind: "search" }],
        [
          "switch",
          {
            id: uuid(7),
            toolCallId: "call_1",
            kind: "switch-model",
            to: { provider: "claude_plan", name: null },
          },
        ],
      ] satisfies ReadonlyArray<readonly [string, typeof Ask.Type]>
    ).map(([name, ask]) => [`in-app-${name}`, { props: inApp, layer: showing(ask) }]),
  ),
  "already-answered": { props, layer: showing(null) },
});
