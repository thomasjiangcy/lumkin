import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Laptop, Smartphone, Tablet } from "lucide";

import { WhatsAppProblem } from "../api/src/connections/whatsapp.ts";
import {
  type Ask,
  type Connection,
  ConnectionKind,
  filesPerMessage,
  maxUploadBytes,
} from "../api/src/api.ts";
import { HandingOver } from "../api/src/live.ts";
import { Device } from "../api/src/login.ts";
import { NoTranscript } from "../api/src/content.ts";
import {
  ModelProvider,
  Permission,
  TranscriptionProblem,
  TranscriptionProvider,
} from "../api/src/providers.ts";
import { en } from "../words/src/en.ts";
import { failureWords } from "../words/src/failures.ts";
import { summaryOf } from "../web/src/domain/thread.ts";
import { connectedWords, type ToolWords, toolWords } from "../web/src/domain/tool-words.ts";
import { aboutWords, missingWords, tooLarge } from "../web/src/thread/components/file-notes.ts";
import { timeOf } from "../web/src/thread/components/clock.ts";
import { kindOf, sizeOf } from "../web/src/thread/components/file-card.ts";
import { deviceIcon, newSignInTitle } from "../web/src/thread/components/devices.ts";
import { titleFor } from "../web/src/domain/asks.ts";
import { providerOf } from "../web/src/domain/providers.ts";
import { problemOf, problemTitle } from "../web/src/domain/problems.ts";
import { uuid } from "../web/src/workbench/uuid.ts";

const source = readFileSync(join(import.meta.dirname, "../web/src/domain/tool-words.ts"), "utf8");
const tools = new Set(
  [...source.slice(source.indexOf("export const toolWords")).matchAll(/case "(\w+)":/g)].map(
    ([, tool = ""]) => tool,
  ),
);

const values = {
  command: "ls",
  path: "notes/trip.md",
  url: "https://example.com",
  objective: "trains",
  pattern: "error",
  name: "Morning summary",
  title: "Dentist",
  nook: "Recipes",
  with: "Noor",
};

const calls = [
  ...[...tools, "something_new"].map((tool) => ({ tool, arguments: values })),
  ...[
    "model",
    "search",
    "browser",
    "telegram",
    "whatsapp",
    "transcription",
    "files",
    "backups",
    "google",
  ].map((service) => ({
    tool: "settings__connect",
    arguments: { service },
  })),
  ...[
    "search",
    "browser",
    "telegram",
    "whatsapp",
    "transcription",
    "backups",
    "google",
    ...ModelProvider.literals,
  ].map((service) => ({ tool: "settings__disconnect", arguments: { service } })),
  { tool: "settings__disconnect", arguments: { service: "google", account: "ana@example.com" } },
  { tool: "nook__go_back", arguments: { nook: "Recipes", version: 2 } },
  { tool: "nook__share", arguments: { nook: "Recipes", with: "Noor", level: "use" } },
  { tool: "nook__update", arguments: { nook: "Recipes", keep_updated: "New ones from chats" } },
  { tool: "nook__update", arguments: { nook: "Recipes", name: "Dinners" } },
  { tool: "nook__update", arguments: { nook: "Recipes", about: "What we cook" } },
  { tool: "nook__update", arguments: { nook: "Recipes", keep_updated: "" } },
  ...["", ...ModelProvider.literals].map((account) => ({
    tool: "settings__disconnect",
    arguments: { service: "model", account },
  })),
  ...[...Permission.literals, "something_new"].map((permission) => ({
    tool: "settings__request_permission",
    arguments: { permission },
  })),
  ...[
    "email.search({})",
    "email.list_drafts({})",
    "email.create_draft({})",
    "email.fetch_attachments({})",
    "email.update ({})",
    "calendar.list ()",
    "documents.search({})",
    "documents.fetch({})",
    "email",
  ].map((code) => ({
    tool: "codemode",
    arguments: { code },
  })),
];

const connected = [
  ...ModelProvider.literals.map((provider) => ({ kind: "model" as const, provider })),
  { kind: "google" as const, account: "ana@example.com" },
  { kind: "google" as const, account: "ana@example.com", without: ["email" as const] },
  { kind: "google" as const, account: "ana@example.com", without: ["calendars" as const] },
  {
    kind: "google" as const,
    account: "ana@example.com",
    without: ["email" as const, "calendars" as const],
  },
  ...Permission.literals.map((permission) => ({
    kind: "permission" as const,
    service: "google" as const,
    account: "ana@example.com",
    permission,
  })),
  { kind: "google-drive" as const },
  { kind: "telegram" as const, account: "lumkin_bot" },
  { kind: "whatsapp" as const, account: "+15550000001" },
  { kind: "search" as const },
  { kind: "browser" as const },
  { kind: "transcription" as const },
  { kind: "machine" as const, name: "Studio" },
  { kind: "ios" as const },
  { kind: "device" as const, device: { app: "safari" as const, system: "iphone" as const } },
  { kind: "large-files" as const },
  { kind: "notifications" as const },
  ...(["moved", "deleted-old", "changed-key"] as const).map((did) => ({
    kind: "files" as const,
    did,
  })),
  ...(["turned-on", "changed"] as const).map((did) => ({ kind: "backups" as const, did })),
  { kind: "invite" as const, name: "Ana" },
  { kind: "credentials" as const, names: ["Planner token"] },
  { kind: "credentials" as const, names: ["Planner token", "Rota key"] },
];

const reasons = [
  "QuotaExhaustedError",
  "AuthenticationError",
  "RateLimitError",
  "InternalProviderError",
  "NetworkError",
  "TimeoutError",
  "ContentPolicyError",
  "SomethingNew",
];

const failures = [
  { message: "Went wrong." },
  ...ModelProvider.literals.flatMap((provider) =>
    reasons.flatMap((reason) =>
      [{}, { resetAt: 1_900_000_000_000 }].map((reset) => ({
        message: "Went wrong.",
        reason,
        provider,
        ...reset,
      })),
    ),
  ),
];

const stored = { type: "file" as const, hash: "a", mediaType: "audio/ogg", size: 60_000 };
const now = 1_800_000_000_000;
const clock = { now, timeZone: "UTC" };

const asked = { id: uuid(7), toolCallId: "call" };

const credential = {
  variable: "PLANNER_TOKEN",
  name: "Planner token",
  addresses: ["planner.example.com"],
  asksFor: "value",
} as const;

const asks: ReadonlyArray<typeof Ask.Type> = [
  ...ConnectionKind.literals.map((kind) => ({ ...asked, kind })),
  { ...asked, kind: "sign-ins" },
  { ...asked, kind: "models" },
  { ...asked, kind: "invite", name: "Ben" },
  ...ModelProvider.literals.flatMap((provider) =>
    [null, "", "Sonnet"].map((name) => ({
      ...asked,
      kind: "switch-model" as const,
      to: { provider, name },
    })),
  ),
  ...(
    [
      { kind: "google", account: "ana@example.com", usedByOthers: false },
      ...ModelProvider.literals.map((provider) => ({
        kind: "model" as const,
        provider,
        inUse: true,
        next: null,
      })),
      { kind: "search", withKey: true },
      { kind: "browser" },
      { kind: "transcription", keyFor: null },
      { kind: "backups", name: "family-backup" },
      { kind: "telegram", account: "lumkin_bot", ends: "bot" },
      { kind: "whatsapp", account: "+15550000001", ends: "number" },
      { kind: "machine", id: uuid(8), name: "Studio" },
      { kind: "credential", variable: "PLANNER_TOKEN", group: null, name: "Planner token" },
    ] as const
  ).map((from) => ({ ...asked, kind: "disconnect" as const, from })),
  ...(
    [
      { kind: "calendar", id: uuid(9), name: "Family", level: "details", newEventsHere: false },
      { kind: "nook", id: uuid(9), name: "Shopping list", level: "use" },
    ] as const
  ).map((what) => ({
    ...asked,
    kind: "share" as const,
    what,
    with: { kind: "group" as const, id: uuid(9), name: "Weekend trip" },
  })),
  ...Permission.literals.map((permission) => ({
    ...asked,
    kind: "permission" as const,
    service: "google" as const,
    account: "ana@example.com",
    permission,
  })),
  { ...asked, kind: "credentials", message: "To check it.", credentials: [credential] },
  {
    ...asked,
    kind: "credentials",
    message: "To check it.",
    credentials: [{ ...credential, asksFor: "addresses" }],
  },
  { ...asked, kind: "credentials", message: "To check it.", credentials: [credential, credential] },
  ...HandingOver.fields.needs.literals.map((needs) => ({
    ...asked,
    kind: "hand-over" as const,
    message: "To book it.",
    needs,
    site: "example.com",
  })),
];

const services: ReadonlyArray<typeof Connection.Type> = [
  ...[true, false].flatMap((refused) => [
    ...ModelProvider.literals.map((provider) => ({ kind: "model" as const, provider, refused })),
    { kind: "telegram" as const, account: "lumkin_bot", canReconnect: true, refused },
    { kind: "google" as const, account: "ana@example.com", refused },
    { kind: "search" as const, refused },
  ]),
  { kind: "browser" },
  ...[null, ...WhatsAppProblem.literals].map((problem) => ({
    kind: "whatsapp" as const,
    account: "+15550000001",
    canReconnect: true,
    problem,
  })),
  ...TranscriptionProvider.literals.flatMap((provider) =>
    [null, ...TranscriptionProblem.literals].map((problem) => ({
      kind: "transcription" as const,
      provider,
      problem,
    })),
  ),
];

const marks = new Map([
  [Laptop, "laptop"],
  [Smartphone, "smartphone"],
  [Tablet, "tablet"],
]);

const devices = Device.fields.app.literals.flatMap((app) =>
  Device.fields.system.literals.map((system) => ({ app, system })),
);

const origin = { source: "telegram", ref: { chat: 42, message: 14, file: "route" } };
const missing = [
  { type: "file" as const, mediaType: "application/pdf", origin },
  { type: "file" as const, mediaType: "application/pdf", origin, awaited: true as const },
];

const heard = [
  { ...stored, seconds: 9 },
  { ...stored, recorded: true as const },
  ...[
    { text: "Hello" },
    { text: "" },
    ...NoTranscript.literals.flatMap((missing) => [
      { missing },
      { missing, until: now - 1000 },
      { missing, until: now + 3_600_000 },
    ]),
  ].map((transcript) => ({ ...stored, recorded: true as const, transcript })),
];

const files = [
  { ...stored, name: "bell.ogg", size: 999 },
  { ...stored, seconds: 95, size: 1000 },
  { ...stored, mediaType: "application/pdf", name: "quote.pdf", size: 999_499 },
  { ...stored, mediaType: "text/plain", size: 1_000_000 },
  { ...stored, mediaType: "text/plain", name: "packing.txt", size: 9_960_000 },
  { ...stored, mediaType: "application/zip", size: 12_400_000 },
];

const summary = (said: ReadonlyArray<ToolWords>, state: "done" | "waiting" | "skipped" = "done") =>
  summaryOf(
    said.map((words, index) => ({
      kind: "tool",
      key: String(index),
      seq: 1,
      words,
      state,
      outputIn: null,
      thread: null,
      failed: false,
    })),
  );

const mixed = ["workspace__read", "web__search", "workspace__read", "current_time", "codemode"];

it("gives the app's tests what the page says, for the app to say the same", async () => {
  const page = {
    tools: calls.map((call) => {
      const said = toolWords(call.tool, call.arguments);
      const { doing, done, code } = said;

      return {
        ...call,
        doing,
        done,
        code,
        summaries: [1, 2, 3].map((count) => summary(Array.from({ length: count }, () => said))),
        waiting: summary([said], "waiting"),
        skipped: summary([said], "skipped"),
      };
    }),
    mixed: [0, 2, 4, 5].map((count) => {
      const tools = mixed.slice(0, count);

      return { tools, summary: summary(tools.map((tool) => toolWords(tool, {}))) };
    }),
    asks: asks.map((ask) => ({ ask, title: titleFor(ask) })),
    services: services.map((service) => {
      const problem = problemOf(service);

      return {
        service,
        title: problem && problemTitle(problem),
        logo: problem?.kind === "model" ? providerOf[problem.provider] : null,
      };
    }),
    devices: devices.map((device) => ({
      device,
      title: newSignInTitle(device),
      mark: marks.get(deviceIcon(device)),
    })),
    connected: connected.map((made) => ({ connected: made, words: connectedWords(made) })),
    heard: heard.flatMap((file) =>
      [true, false].map((waiting) => ({
        file,
        waiting,
        now,
        note:
          aboutWords(file, waiting, clock)?.replace(timeOf(now + 3_600_000, clock), "UNTIL") ??
          null,
      })),
    ),
    files: files.map((file) => ({
      file,
      about: `${kindOf(file.mediaType, "name" in file ? file.name : undefined, "seconds" in file ? file.seconds : undefined)} · ${sizeOf(file.size)}`,
    })),
    missing: missing.flatMap((file) =>
      [true, false].map((waiting) => ({
        file,
        waiting,
        about: `${kindOf(file.mediaType)} · ${missingWords(file, waiting)}`,
      })),
    ),
    limits: { filesPerMessage, maxUploadBytes, tooLarge },
    failures: failures.map((why) => ({
      why,
      ...failureWords(en, why, {
        resets: () => en.failuresResets({ when: "RESETS" }),
        waits: () => en.failuresWaitUntil({ time: "UNTIL" }),
      }),
    })),
  };

  await expect(`${JSON.stringify(page, null, 2)}\n`).toMatchFileSnapshot("SharedTests/page.json");
});
