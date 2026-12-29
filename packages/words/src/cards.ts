import type { Held as HeldSchema } from "@lumkin/api/held.ts";

import { type Line, linesOf, type Paragraph, written } from "./emails.ts";
import type { Words } from "./en.ts";
import { type Dates, invitationParts, invitedWords } from "./invitations.ts";

type Held = typeof HeldSchema.Type;
type Action = Held["action"];

export interface Card {
  readonly lines: ReadonlyArray<Line>;
  readonly title: Line;
  readonly under: ReadonlyArray<Line>;
  readonly guests: ReadonlyArray<{
    readonly name: string;
    readonly email: string;
    readonly changed: boolean;
  }>;
  readonly alsoTold: string | null;
  readonly paragraphs: ReadonlyArray<Paragraph>;
  readonly littleChanged: boolean;
}

export const cardOf = (
  words: Words,
  dates: Omit<Dates, "asOf">,
  { action, changedAt }: Pick<Held, "action" | "changedAt">,
  before: Action | null,
  showFrom: boolean,
): Card => {
  if (action.kind === "email") {
    const was = before?.kind === "email" ? before : null;

    return {
      lines: linesOf(words, action, was, showFrom),
      title: {
        text: action.subject === "" ? words.emailNoSubject : action.subject,
        changed: was !== null && was.subject !== action.subject,
      },
      under: [],
      guests: [],
      alsoTold: null,
      ...written(action.text, was?.text ?? null),
    };
  }
  if (action.kind === "share") {
    const { name } = action.group;

    return {
      lines: [
        {
          text: name === null ? words.shareWithGroup : words.shareWith({ group: name }),
          changed: false,
        },
      ],
      title: { text: action.words, changed: false },
      under: [],
      guests: [],
      alsoTold: action.why,
      paragraphs: [],
      littleChanged: false,
    };
  }
  const was = before?.kind === "invitation" ? before : null;

  return {
    ...invitationParts(words, { ...dates, asOf: changedAt }, action, was, showFrom),
    title: {
      text: action.title === "" ? words.invitationNoTitle : action.title,
      changed: was !== null && was.title !== action.title,
    },
    ...written(action.notes, was?.notes ?? null),
  };
};

export const cardWords = (words: Words, { kind }: Action) => {
  switch (kind) {
    case "email":
      return {
        send: words.buttonsSend,
        sendAgain: words.buttonsSendAgain,
        discard: words.buttonsDiscard,
        sending: words.emailSending,
        sent: words.emailSent,
        failed: words.emailFailed,
        discarded: words.emailDiscarded,
        unsure: words.emailUnsure,
      };
    case "invitation":
      return {
        send: words.buttonsInvite,
        sendAgain: words.buttonsTryAgain,
        discard: words.buttonsDiscard,
        sending: words.invitationSending,
        sent: words.invitationSent,
        failed: words.invitationFailed,
        discarded: words.invitationDiscarded,
        unsure: words.emailUnsure,
      };
    case "share":
      return {
        send: words.buttonsAllow,
        sendAgain: words.buttonsTryAgain,
        discard: words.buttonsDontAllow,
        sending: words.shareSharing,
        sent: words.shareShared,
        failed: words.shareFailed,
        discarded: words.shareNotShared,
        unsure: words.shareUnsure,
      };
  }
};

const sentWords = (words: Words, action: Action) => {
  if (action.kind === "invitation") {
    return invitedWords(words, action);
  }
  if (action.kind === "share") {
    const { name } = action.group;

    return name === null ? words.shareSharedWithGroup : words.shareSharedWith({ group: name });
  }
  const [first = "", ...others] = [...action.to, ...action.cc, ...action.bcc];

  return others.length === 0
    ? words.emailSentTo({ who: first })
    : words.emailSentToOthers({ who: first, count: others.length });
};

export const foldedWords = (words: Words, { state, action }: Pick<Held, "state" | "action">) => {
  switch (state) {
    case "dropped":
      return cardWords(words, action).discarded;
    case "unsure":
      return cardWords(words, action).unsure;
    case "outdated":
      return words.shareOutdated;
    case "replaced":
      return words.emailEarlierVersion;
    default:
      return sentWords(words, action);
  }
};
