import { Case } from "@effect/ui/testing";
import { Layer, Stream } from "effect";

import type { Connection } from "@lumkin/api";
import { ReadConnections } from "#queries/read-connections.ts";
import { statuses } from "#workbench/statuses.ts";
import { ReconnectPageNoDeps } from "./reconnect-page.ts";

const plan = { kind: "model", provider: "chatgpt_plan", refused: true } as const;
const claude = { kind: "model", provider: "claude_plan", refused: false } as const;
const bot = {
  kind: "telegram",
  account: "lumkin_home_bot",
  canReconnect: true,
  refused: true,
} as const;
const number = { kind: "whatsapp", account: "+15550000001", canReconnect: true } as const;
const cloudflare = { kind: "transcription", provider: "cloudflare_workers_ai" } as const;

const gmail = { kind: "google", account: "ana@example.com", refused: true } as const;

const showing = (
  kind: "model" | "telegram" | "whatsapp" | "transcription" | "notifications" | "google",
  connections: ReadonlyArray<typeof Connection.Type>,
  reconnecting = false,
) => ({
  props: { kind },
  model: { connections, reconnecting, done: false },
  layer: Layer.merge(
    ReadConnections.toLayer(() => Stream.concat(Stream.make(connections), Stream.never)),
    statuses(),
  ),
});

export const ReconnectPageCases = Case.make(ReconnectPageNoDeps, {
  first: showing("model", []),
  model: showing("model", [plan]),
  "model-another": showing("model", [plan, claude]),
  "model-signing-in": showing("model", [plan], true),
  telegram: showing("telegram", [bot]),
  "telegram-token": showing("telegram", [bot], true),
  "telegram-guest": showing("telegram", [{ ...bot, canReconnect: false }]),
  whatsapp: showing("whatsapp", [{ ...number, problem: "unlinked" }]),
  "whatsapp-blocked": showing("whatsapp", [{ ...number, problem: "blocked" }]),
  "whatsapp-outdated": showing("whatsapp", [{ ...number, problem: "outdated" }]),
  "whatsapp-linking": showing("whatsapp", [{ ...number, problem: "blocked" }], true),
  "whatsapp-guest": showing("whatsapp", [{ ...number, canReconnect: false, problem: "unlinked" }]),
  notifications: showing("notifications", []),
  google: showing("google", [gmail]),
  transcription: showing("transcription", [{ ...cloudflare, problem: "refused" }]),
  "transcription-account": showing("transcription", [{ ...cloudflare, problem: "account" }]),
});
