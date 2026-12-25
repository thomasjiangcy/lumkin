import { Schema } from "effect";

import { type Ask, Disconnecting, ModelSwitch, type PermissionProblem } from "@lumkin/api";
import type { ModelProvider, PermissionAsked } from "@lumkin/api/providers.ts";
import { words } from "#words.ts";
import { connectionNames, onPlan, services, transcriptionServices } from "./providers.ts";

export const Asked = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("switch-model"), to: ModelSwitch }),
  Schema.Struct({ kind: Schema.Literal("disconnect"), from: Disconnecting }),
]);

const switchQuestion = ({ provider, name }: typeof ModelSwitch.Type) =>
  name === null
    ? words.switchModelToYours({ name: connectionNames[provider] })
    : name === ""
      ? words.switchModelToOwnModel({ name: connectionNames[provider] })
      : words.switchModelTo({ name });

const uncached = (first: string, provider: typeof ModelProvider.Type) =>
  words.sentences({
    first,
    second: onPlan.has(provider) ? words.switchModelUncachedPlan : words.switchModelUncachedApi,
  });

const keptFor: Readonly<Record<typeof ModelProvider.Type, string>> = {
  claude_plan: words.disconnectClaudePlanNote,
  chatgpt_plan: words.disconnectChatgptPlanNote,
  anthropic_api: words.disconnectKeyNote({ service: services.anthropic_api }),
  openai_api: words.disconnectKeyNote({ service: services.openai_api }),
};

const disconnectWords = (from: typeof Disconnecting.Type) => {
  switch (from.kind) {
    case "google":
      return {
        title: words.disconnectTitle({ name: from.account }),
        facts: from.usedByOthers ? words.disconnectGoogleSharedFacts : words.disconnectGoogleFacts,
        note: from.usedByOthers
          ? words.disconnectGoogleNote
          : words.sentences({
              first: words.disconnectGoogleNote,
              second: words.disconnectGoogleElsewhere,
            }),
      };
    case "model":
      return {
        title: onPlan.has(from.provider)
          ? words.disconnectPlan({ service: services[from.provider] })
          : words.disconnectKey({ service: services[from.provider] }),
        facts:
          from.next === null
            ? words.disconnectOnlyModel
            : from.inUse
              ? uncached(
                  words.disconnectModelInUse({ name: connectionNames[from.next] }),
                  from.next,
                )
              : words.disconnectModelNotInUse,
        note: keptFor[from.provider],
      };
    case "search":
      return {
        title: words.disconnectTitle({ name: words.servicesSearch }),
        facts: words.disconnectSearchFacts,
        note: from.withKey ? words.disconnectKeyNote({ service: words.servicesSearch }) : null,
      };
    case "transcription":
      return {
        title: words.disconnectTranscription,
        facts: words.disconnectTranscriptionFacts,
        note:
          from.keyFor === null
            ? null
            : words.disconnectTokenNote({ service: transcriptionServices[from.keyFor].name }),
      };
    case "telegram":
      return {
        title: words.disconnectTitle({ name: `@${from.account}` }),
        facts:
          from.ends === "everyone"
            ? words.sentences({
                first: words.disconnectTelegramFacts,
                second: words.disconnectTelegramEveryone,
              })
            : words.disconnectTelegramFacts,
        note: from.ends === "pairing" ? null : words.disconnectTelegramNote,
      };
    case "machine":
      return {
        title: words.disconnectMachine({ name: from.name }),
        facts: words.disconnectMachineFacts,
        note: null,
      };
  }
};

const buttonWords = ({ kind }: typeof Disconnecting.Type) => {
  switch (kind) {
    case "machine":
      return {
        accept: words.buttonsRemove,
        accepting: words.buttonsRemoving,
        accepted: words.buttonsRemoved,
      };
    case "transcription":
      return {
        accept: words.buttonsTurnOff,
        accepting: words.buttonsTurningOff,
        accepted: words.buttonsTurnedOff,
      };
    default:
      return {
        accept: words.buttonsDisconnect,
        accepting: words.buttonsDisconnecting,
        accepted: words.buttonsDisconnected,
      };
  }
};

export const wordsFor = (asked: typeof Asked.Type) =>
  asked.kind === "switch-model"
    ? {
        title: switchQuestion(asked.to),
        facts: uncached(words.switchModelFacts, asked.to.provider),
        note: null,
        accept: words.buttonsSwitch,
        accepting: words.buttonsSwitching,
        accepted: words.buttonsSwitched,
      }
    : {
        ...disconnectWords(asked.from),
        ...buttonWords(asked.from),
      };

export const permissionCard = ({ permission, account }: typeof PermissionAsked.Type) => {
  const facts = words.permissionCardFacts({ account });
  const withoutSending = (first: string) =>
    words.sentences({ first, second: words.permissionCardCannotSend });

  switch (permission) {
    case "read_email":
      return { title: words.permissionCardReadEmail, facts };
    case "write_drafts":
      return { title: words.permissionCardWriteDrafts, facts: withoutSending(facts) };
    case "organize_email":
      return {
        title: words.permissionCardOrganizeEmail,
        facts: withoutSending(words.permissionCardOrganizeEmailFacts({ account })),
      };
    case "read_calendars":
      return { title: words.permissionCardReadCalendars, facts };
    case "change_events":
      return { title: words.permissionCardChangeEvents, facts };
  }
};

export const problemWords = (problem: typeof PermissionProblem.Type, account: string) => {
  switch (problem.why) {
    case "not-allowed":
      return words.permissionCardNotAllowed;
    case "other-account":
      return words.permissionCardOtherAccount({ picked: problem.account ?? "", account });
    case "left-out":
      return words.permissionCardLeftOut;
  }
};

export const titleFor = (ask: typeof Ask.Type) => {
  switch (ask.kind) {
    case "model":
      return words.cardsModel;
    case "search":
      return words.cardsSearch;
    case "google":
      return words.cardsConnect({ name: words.servicesGoogle });
    case "telegram":
      return words.cardsConnect({ name: words.servicesTelegram });
    case "large-files":
      return words.cardsLargeFiles;
    case "transcription":
      return words.cardsTranscription;
    case "files":
      return words.cardsFiles;
    case "machine":
      return words.cardsMachine;
    case "ios":
      return words.cardsApp;
    case "sign-ins":
      return words.cardsSignIns;
    case "invite":
      return words.cardsInvite({ name: ask.name });
    case "switch-model":
    case "disconnect":
      return wordsFor(ask).title;
    case "permission":
      return permissionCard(ask).title;
  }
};
