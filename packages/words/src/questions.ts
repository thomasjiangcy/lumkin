import type { Ask, Disconnecting, ModelSwitch, Sharing } from "@lumkin/api";
import type { HandingOver } from "@lumkin/api/live.ts";

import type { Words } from "./en.ts";
import { inTurn } from "./in-turn.ts";
import { connectionName, onPlan, servicesIn } from "./services.ts";

export type SettingUp = Exclude<
  typeof Ask.Type,
  { kind: "switch-model" | "disconnect" | "share" | "permission" }
>;

const handOverTitle = (words: Words, { needs, site }: typeof HandingOver.Type) => {
  switch (needs) {
    case "sign-in":
      return words.cardsSignInAt({ site });
    case "code":
      return words.cardsEnterCodeAt({ site });
    case "payment":
      return words.cardsPayAt({ site });
    case "person-check":
      return words.cardsPersonCheckAt({ site });
    case "other":
      return words.cardsStepAt({ site });
  }
};

export const setUpTitle = (words: Words, ask: SettingUp) => {
  switch (ask.kind) {
    case "model":
      return words.cardsModel;
    case "images":
      return words.cardsImages;
    case "search":
      return words.cardsSearch;
    case "browser":
      return words.cardsBrowser;
    case "google":
      return words.cardsConnect({ name: words.servicesGoogle });
    case "telegram":
      return words.cardsConnect({ name: words.servicesTelegram });
    case "whatsapp":
      return words.cardsConnect({ name: words.servicesWhatsapp });
    case "large-files":
      return words.cardsLargeFiles;
    case "transcription":
      return words.cardsTranscription;
    case "files":
      return words.cardsFiles;
    case "backups":
      return words.cardsBackups;
    case "notifications":
      return words.cardsNotifications;
    case "machine":
      return words.cardsMachine;
    case "ios":
      return words.cardsAddSignIn;
    case "sign-ins":
      return words.cardsSignIns;
    case "models":
      return words.cardsModels;
    case "google-drive":
      return words.googleDriveCardTitle;
    case "credentials": {
      const [{ name, asksFor }, ...others] = ask.credentials;

      if (others.length > 0) {
        return words.cardsCredentials({ count: ask.credentials.length });
      }
      return asksFor === "addresses"
        ? words.cardsCredentialAddress({ name })
        : words.cardsCredential({ name });
    }
    case "hand-over":
      return handOverTitle(words, ask);
    case "invite":
      return words.cardsInvite({ name: ask.name });
  }
};

export const googleDriveFacts = (words: Words, neededBy: string | null) =>
  neededBy === null
    ? words.googleDriveCardFacts
    : words.googleDriveCardNeededBy({ name: neededBy });

export const switchQuestion = (words: Words, { provider, name }: typeof ModelSwitch.Type) =>
  name === null
    ? words.switchModelToYours({ name: connectionName(words, provider) })
    : name === ""
      ? words.switchModelToOwnModel({ name: connectionName(words, provider) })
      : words.switchModelTo({ name });

export const disconnectQuestion = (words: Words, from: typeof Disconnecting.Type) => {
  switch (from.kind) {
    case "google":
      return words.disconnectTitle({ name: from.account });
    case "model": {
      const service = servicesIn(words)[from.provider];

      return onPlan.has(from.provider)
        ? words.disconnectPlan({ service })
        : words.disconnectKey({ service });
    }
    case "search":
      return words.disconnectTitle({ name: words.servicesSearch });
    case "browser":
      return words.disconnectTitle({ name: words.servicesBrowser });
    case "transcription":
      return words.disconnectTranscription;
    case "telegram":
      return words.disconnectTitle({ name: `@${from.account}` });
    case "whatsapp":
      return words.disconnectTitle({ name: words.servicesWhatsapp });
    case "backups":
      return words.disconnectBackups;
    case "machine":
    case "credential":
      return words.disconnectMachine({ name: from.name });
  }
};

export const sharingQuestion = (words: Words, { what, with: who }: typeof Sharing.Type) =>
  what.kind === "calendar"
    ? words.sharingCalendar({ name: what.name, who: who.name })
    : words.sharingNook({ name: what.name, who: who.name });

export const sharingFacts = (words: Words, { what, with: who }: typeof Sharing.Type) => {
  switch (what.level) {
    case "busy":
      return words.sharingBusy;
    case "details":
      return words.sharingDetails;
    case "edit":
      return inTurn(words, words.sharingEdit, what.newEventsHere ? words.sharingNewEvents : null);
    case "see":
      return who.kind === "group" ? words.sharingGroupSee : words.sharingPersonSee;
    case "use":
      return who.kind === "group" ? words.sharingGroupUse : words.sharingPersonUse;
    case "change":
      return words.sharingPersonChange;
  }
};
