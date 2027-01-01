import type { Held as HeldSchema } from "@lumkin/api/held.ts";

import { type Line, linesOf, type Paragraph, written } from "./emails.ts";
import type { Words } from "./en.ts";
import { type Dates, invitationParts, invitedWords, timesWords } from "./invitations.ts";

type Held = typeof HeldSchema.Type;
type Action = Held["action"];
type Share = Extract<Action, { readonly kind: "share" }>;

export interface Shown {
  readonly title: string | null;
  readonly when: ReadonlyArray<Line>;
  readonly under: ReadonlyArray<Line>;
  readonly paragraphs: ReadonlyArray<Paragraph>;
}

export interface Card {
  readonly lines: ReadonlyArray<Line>;
  readonly title: Line;
  readonly when: ReadonlyArray<Line>;
  readonly under: ReadonlyArray<Line>;
  readonly shown: Shown | null;
  readonly guests: ReadonlyArray<{
    readonly name: string;
    readonly email: string;
    readonly changed: boolean;
  }>;
  readonly alsoTold: string | null;
  readonly paragraphs: ReadonlyArray<Paragraph>;
  readonly littleChanged: boolean;
}

const same = (text: string): Line => ({ text, changed: false });

const justWords = (text: string): Shown => ({
  title: null,
  when: [],
  under: [],
  paragraphs: written(text, null).paragraphs,
});

type Event = Extract<Share["record"], { readonly kind: "event" }>;

const eventShown = (words: Words, dates: Dates, record: Event): Shown => {
  const { when, repeats } = timesWords(words, dates, record);

  return {
    title: record.title === "" ? words.invitationNoTitle : record.title,
    when: when.map(same),
    under: [
      ...repeats,
      ...(record.place === "" ? [] : [record.place]),
      ...(record.calendar === null ? [] : [words.shareOnCalendar({ name: record.calendar.name })]),
    ].map(same),
    paragraphs: written(record.notes, null).paragraphs,
  };
};

const shareTitle = (words: Words, { group: { name }, record }: Share) => {
  if (record?.kind === "note") {
    return name === null ? words.shareKnowGroup : words.shareKnow({ group: name });
  }
  return name === null ? words.shareWithGroup : words.shareWith({ group: name });
};

const shareCard = (words: Words, dates: Dates, share: Share, asked: boolean): Card => ({
  lines: [],
  when: [],
  guests: [],
  paragraphs: [],
  littleChanged: false,
  ...(asked && share.record?.kind === "event"
    ? {
        title: same(
          share.group.name === null
            ? words.shareAlwaysGroup
            : words.shareAlways({ group: share.group.name }),
        ),
        under: [same(words.shareAllOfIt)],
        shown: eventShown(words, dates, share.record),
        alsoTold: null,
      }
    : {
        title: same(shareTitle(words, share)),
        under: [],
        shown: justWords(share.words),
        alsoTold: share.why,
      }),
});

export const cardOf = (
  words: Words,
  dates: Omit<Dates, "asOf">,
  { action, state, changedAt }: Pick<Held, "action" | "state" | "changedAt">,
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
      when: [],
      under: [],
      shown: null,
      guests: [],
      alsoTold: null,
      ...written(action.text, was?.text ?? null),
    };
  }
  if (action.kind === "share") {
    return shareCard(words, { ...dates, asOf: changedAt }, action, state === "asked");
  }
  const was = before?.kind === "invitation" ? before : null;

  return {
    ...invitationParts(words, { ...dates, asOf: changedAt }, action, was, showFrom),
    shown: null,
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

export const canAlwaysAllow = ({ record }: Share) => record?.kind === "event";

export const recordChoices = (words: Words, { record }: Share) =>
  record?.kind === "event" && record.calendar !== null
    ? { record: words.buttonsThisEvent, calendar: words.buttonsWholeCalendar }
    : { record: words.buttonsAlwaysAllow, calendar: null };

const sharedWords = (words: Words, { group: { name } }: Share, answer: string | null) => {
  switch (answer) {
    case "calendar":
      return name === null
        ? words.shareCalendarSharedGroup
        : words.shareCalendarShared({ group: name });
    case "record":
      return name === null
        ? words.shareAlwaysSharedGroup
        : words.shareAlwaysShared({ group: name });
    default:
      return name === null ? words.shareSharedWithGroup : words.shareSharedWith({ group: name });
  }
};

const sentWords = (words: Words, action: Action, answer: string | null) => {
  if (action.kind === "invitation") {
    return invitedWords(words, action);
  }
  if (action.kind === "share") {
    return sharedWords(words, action, answer);
  }
  const [first = "", ...others] = [...action.to, ...action.cc, ...action.bcc];

  return others.length === 0
    ? words.emailSentTo({ who: first })
    : words.emailSentToOthers({ who: first, count: others.length });
};

export const foldedWords = (
  words: Words,
  { state, action, answer }: Pick<Held, "state" | "action" | "answer">,
) => {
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
      return sentWords(words, action, answer);
  }
};
