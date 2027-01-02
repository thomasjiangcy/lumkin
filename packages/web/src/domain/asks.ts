import { Schema } from "effect";

import { type Ask, Disconnecting, ModelSwitch, type PermissionProblem, Sharing } from "@lumkin/api";
import type { ImageProvider, ModelProvider, PermissionAsked } from "@lumkin/api/providers.ts";
import {
  disconnectQuestion,
  setUpTitle,
  sharingFacts,
  sharingQuestion,
  switchQuestion,
} from "@lumkin/words/questions.ts";
import { words } from "#words.ts";
import { connectionNames, onPlan, services, transcriptionServices } from "./providers.ts";

export const Asked = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("switch-model"), to: ModelSwitch }),
  Schema.Struct({ kind: Schema.Literal("disconnect"), from: Disconnecting }),
  Schema.Struct({ kind: Schema.Literal("share"), ...Sharing.fields }),
]);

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
  google_api: words.disconnectKeyNote({ service: services.google_api }),
};

const withImages = (first: string, images: typeof ImageProvider.Type | null | undefined) =>
  images === undefined
    ? first
    : words.sentences({
        first,
        second:
          images === null
            ? words.disconnectNoImages
            : words.disconnectImagesFrom({ service: services[images] }),
      });

const disconnectWords = (from: typeof Disconnecting.Type) => {
  switch (from.kind) {
    case "google":
      return {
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
        facts: withImages(
          from.next === null
            ? words.disconnectOnlyModel
            : from.inUse
              ? uncached(
                  words.disconnectModelInUse({ name: connectionNames[from.next] }),
                  from.next,
                )
              : words.disconnectModelNotInUse,
          from.imagesFrom,
        ),
        note: keptFor[from.provider],
      };
    case "search":
      return {
        facts: words.disconnectSearchFacts,
        note: from.withKey ? words.disconnectKeyNote({ service: words.servicesSearch }) : null,
      };
    case "browser":
      return {
        facts: words.disconnectBrowserFacts,
        note: words.disconnectKeyNote({ service: words.servicesBrowser }),
      };
    case "transcription":
      return {
        facts: words.disconnectTranscriptionFacts,
        note:
          from.keyFor === null
            ? null
            : words.disconnectTokenNote({ service: transcriptionServices[from.keyFor].name }),
      };
    case "telegram":
    case "whatsapp": {
      const facts = words.disconnectChannelFacts({
        app: from.kind === "telegram" ? words.servicesTelegram : words.servicesWhatsapp,
      });

      return {
        facts:
          from.ends === "everyone"
            ? words.sentences({ first: facts, second: words.disconnectEveryone })
            : facts,
        note:
          from.kind === "whatsapp" || from.ends === "pairing" ? null : words.disconnectTelegramNote,
      };
    }
    case "backups":
      return { facts: words.disconnectBackupsFacts({ name: from.name }), note: null };
    case "machine":
      return {
        facts: words.disconnectMachineFacts,
        note: null,
      };
    case "credential":
      return { facts: words.disconnectCredentialFacts, note: null };
  }
};

const buttonWords = ({ kind }: typeof Disconnecting.Type) => {
  switch (kind) {
    case "machine":
    case "credential":
      return {
        accept: words.buttonsRemove,
        accepting: words.buttonsRemoving,
        accepted: words.buttonsRemoved,
      };
    case "transcription":
    case "backups":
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

export const wordsFor = (asked: typeof Asked.Type) => {
  switch (asked.kind) {
    case "switch-model":
      return {
        title: switchQuestion(words, asked.to),
        facts: uncached(words.switchModelFacts, asked.to.provider),
        note: null,
        accept: words.buttonsSwitch,
        accepting: words.buttonsSwitching,
        accepted: words.buttonsSwitched,
      };
    case "disconnect":
      return {
        title: disconnectQuestion(words, asked.from),
        ...disconnectWords(asked.from),
        ...buttonWords(asked.from),
      };
    case "share":
      return {
        title: sharingQuestion(words, asked),
        facts: sharingFacts(words, asked),
        note: null,
        accept: words.buttonsAllow,
        accepting: words.shareSharing,
        accepted: words.shareShared,
      };
  }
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
    case "read_files":
      return {
        title: words.permissionCardReadFiles,
        facts: words.permissionCardReadFilesFacts({ account }),
      };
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
    case "switch-model":
    case "disconnect":
    case "share":
      return wordsFor(ask).title;
    case "permission":
      return permissionCard(ask).title;
    default:
      return setUpTitle(words, ask);
  }
};
