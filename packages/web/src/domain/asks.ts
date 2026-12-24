import { Schema } from "effect";

import { type Ask, Disconnecting, ModelSwitch, type PermissionProblem } from "@lumkin/api";
import type { ModelProvider, PermissionAsked } from "@lumkin/api/providers.ts";
import {
  connectionNames,
  credentialNames,
  onPlan,
  providerNames,
  transcriptionServices,
} from "./providers.ts";

export const Asked = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("switch-model"), to: ModelSwitch }),
  Schema.Struct({ kind: Schema.Literal("disconnect"), from: Disconnecting }),
]);

const forgottenKey = (name: string, key = "key") =>
  `Lumkin forgets your ${name} ${key}. The ${key} itself still works until you delete it at ${name}.`;

const switchQuestion = ({ provider, name }: typeof ModelSwitch.Type) =>
  name === null
    ? `Switch to your ${connectionNames[provider]}?`
    : name === ""
      ? `Switch back to your ${connectionNames[provider]}'s own model?`
      : `Switch to ${name}?`;

const uncached = (provider: typeof ModelProvider.Type) =>
  `Each thread's next reply reads it without the cache, which ${onPlan.has(provider) ? "uses more of your plan" : "costs more"}.`;

const keptFor: Readonly<Record<typeof ModelProvider.Type, string>> = {
  claude_plan: "You stay signed in to Claude on Lumkin's computer.",
  chatgpt_plan: "To use ChatGPT again, you sign in again.",
  anthropic_api: forgottenKey(providerNames.anthropic),
  openai_api: forgottenKey(providerNames.openai),
};

const disconnectWords = (from: typeof Disconnecting.Type) => {
  switch (from.kind) {
    case "google":
      return {
        title: `Disconnect ${from.account}?`,
        facts: from.usedByOthers
          ? "Lumkin won't be able to use its Gmail or Calendar for you. Someone else here uses it too, so theirs stays connected."
          : "Lumkin won't be able to use its Gmail or Calendar, and its access ends at Google too.",
        note: `Its events leave Lumkin, and so do your reminders about them. What it already read stays in your threads.${from.usedByOthers ? "" : " Another Lumkin set up with the same Google app loses this account as well."}`,
      };
    case "model":
      return {
        title: `Disconnect your ${credentialNames[from.provider]}?`,
        facts:
          from.next === null
            ? "It's the only one connected, so Lumkin can't reply anywhere until you connect another."
            : from.inUse
              ? `Lumkin will think with your ${connectionNames[from.next]} instead. ${uncached(from.next)}`
              : "Lumkin isn't using it now, so its replies don't change.",
        note: keptFor[from.provider],
      };
    case "search":
      return {
        title: "Disconnect Parallel?",
        facts: "Lumkin can still search the web, just not as much.",
        note: from.withKey ? forgottenKey("Parallel") : null,
      };
    case "transcription":
      return {
        title: "Turn off transcription?",
        facts: "Lumkin won't be able to transcribe audio from you, or anyone you've invited.",
        note:
          from.keyFor === null
            ? null
            : forgottenKey(transcriptionServices[from.keyFor].name, "token"),
      };
    case "telegram":
      return {
        title: `Disconnect @${from.account}?`,
        facts: `Your Telegram messages won't reach Lumkin, and Lumkin can't reply there.${from.ends === "everyone" ? " It stops for everyone else here too." : ""}`,
        note: from.ends === "pairing" ? null : "The bot itself stays yours, in BotFather.",
      };
    case "machine":
      return {
        title: `Remove ${from.name}?`,
        facts: "It disconnects now, and can't connect again unless you add it again.",
        note: null,
      };
  }
};

const buttonWords = ({ kind }: typeof Disconnecting.Type) => {
  switch (kind) {
    case "machine":
      return { accept: "Remove", accepting: "Removing…", accepted: "Removed" };
    case "transcription":
      return { accept: "Turn off", accepting: "Turning off…", accepted: "Turned off" };
    default:
      return { accept: "Disconnect", accepting: "Disconnecting…", accepted: "Disconnected" };
  }
};

export const wordsFor = (asked: typeof Asked.Type) =>
  asked.kind === "switch-model"
    ? {
        title: switchQuestion(asked.to),
        facts: `Lumkin thinks with it in every thread. ${uncached(asked.to.provider)}`,
        note: null,
        accept: "Switch",
        accepting: "Switching…",
        accepted: "Switched",
      }
    : {
        ...disconnectWords(asked.from),
        ...buttonWords(asked.from),
      };

const cannotSend = "Google's page also mentions sending, but Lumkin can't send email.";

export const permissionCard = ({ permission, account }: typeof PermissionAsked.Type) => {
  switch (permission) {
    case "read_email":
      return { title: "Let Lumkin read your email?", facts: `In ${account}.` };
    case "write_drafts":
      return { title: "Let Lumkin write drafts?", facts: `In ${account}. ${cannotSend}` };
    case "organize_email":
      return {
        title: "Let Lumkin tidy your email?",
        facts: `Archive it and mark it as read, in ${account}. ${cannotSend}`,
      };
    case "read_calendars":
      return { title: "Let Lumkin see your calendars?", facts: `In ${account}.` };
    case "change_events":
      return { title: "Let Lumkin change your calendar?", facts: `In ${account}.` };
  }
};

export const problemWords = (problem: typeof PermissionProblem.Type, account: string) => {
  switch (problem.why) {
    case "not-allowed":
      return "Google says you didn't allow it.";
    case "other-account":
      return `You picked ${problem.account}. Pick ${account} instead.`;
    case "left-out":
      return "Google left out something Lumkin could already do. Try again, and leave everything ticked.";
  }
};

export const titleFor = (ask: typeof Ask.Type) => {
  switch (ask.kind) {
    case "model":
      return "Connect a model to think with";
    case "search":
      return "Get more web searches";
    case "google":
      return "Connect Google";
    case "telegram":
      return "Connect Telegram";
    case "large-files":
      return "Download big files from Telegram";
    case "transcription":
      return "Let Lumkin transcribe audio";
    case "files":
      return "Where files are kept";
    case "machine":
      return "Add a machine";
    case "ios":
      return "Connect the Lumkin app";
    case "sign-ins":
      return "Where you're signed in";
    case "invite":
      return `Invite ${ask.name}`;
    case "switch-model":
    case "disconnect":
      return wordsFor(ask).title;
    case "permission":
      return permissionCard(ask).title;
  }
};
