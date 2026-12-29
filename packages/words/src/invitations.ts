import type { InvitationToSend, Invited } from "@lumkin/api/held.ts";

import type { Line } from "./emails.ts";
import type { Words } from "./en.ts";

type Invitation = typeof InvitationToSend.Type;
type Guest = typeof Invited.Type;
type Times = Pick<
  Invitation,
  "starts" | "ends" | "timeZone" | "abroad" | "nextDates" | "lastDate" | "goesOn"
>;

export interface Dates {
  readonly locale: string;
  readonly hourCycle?: "h23";
  readonly asOf: number;
}

const dayLong = 86_400_000;
const soonDays = 300;

const wall = (time: string) => Date.parse(time.length === 10 ? `${time}T00:00Z` : `${time}Z`);

export const dayPage = (locale: string, { starts }: Pick<Invitation, "starts">) => {
  const day = (part: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...part, timeZone: "UTC" })
      .formatToParts(wall(starts))
      .find(({ type }) => type === "weekday" || type === "day")?.value ?? "";

  return { weekday: day({ weekday: "short" }), day: day({ day: "numeric" }) };
};

const dayIn = ({ locale, asOf }: Dates, time: number) =>
  new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(Math.abs(time - asOf) > soonDays * dayLong ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(time);

const zoneIn = ({ locale }: Dates, time: number, timeZone: string) =>
  new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: "longGeneric" })
    .formatToParts(time)
    .find(({ type }) => type === "timeZoneName")?.value ?? timeZone;

const whenLines = (
  words: Words,
  dates: Dates,
  { starts, ends, timeZone, abroad }: Times,
): ReadonlyArray<string> => {
  const [from, to] = [wall(starts), wall(ends)];
  const day = (time: number) => dayIn(dates, time);
  const [first, last] = [day(from), day(Math.max(from, to - 1))];

  if (timeZone === null) {
    return [
      first === last
        ? words.timesAllDay({ day: first })
        : words.timesRange({ from: first, to: last }),
    ];
  }
  const clock = new Intl.DateTimeFormat(dates.locale, {
    minute: "2-digit",
    timeZone: "UTC",
    ...(dates.hourCycle === undefined
      ? { hour: "numeric" }
      : { hour: "2-digit", hourCycle: dates.hourCycle }),
  });
  const times = words.timesRange({
    from: clock.format(from),
    to:
      first === last
        ? clock.format(to)
        : words.timesDayTime({ day: day(to), time: clock.format(to) }),
  });

  return [
    first,
    abroad ? words.invitationInZone({ times, zone: zoneIn(dates, from, timeZone) }) : times,
  ];
};

const repeatsLine = (
  words: Words,
  dates: Dates,
  { nextDates, lastDate, goesOn }: Times,
): ReadonlyArray<string> => {
  const day = (time: string) => dayIn(dates, wall(time));
  const named = { dates: nextDates.map(day).join("; ") };

  return nextDates.length === 0
    ? []
    : [
        lastDate !== null
          ? words.invitationRepeatsUntil({ ...named, day: day(lastDate) })
          : goesOn
            ? words.invitationRepeatsOn(named)
            : words.invitationRepeats(named),
      ];
};

export const timesWords = (words: Words, dates: Dates, times: Times): ReadonlyArray<string> => [
  ...whenLines(words, dates, times),
  ...repeatsLine(words, dates, times),
];

const nameOf = ({ name, email }: Guest) => (name === "" ? email : name);

const marking =
  (before: Invitation | null) =>
  (
    say: (invitation: Invitation) => ReadonlyArray<string>,
    now: Invitation,
  ): ReadonlyArray<Line> => {
    const was = before === null ? [] : say(before);

    return say(now).map((text, index) => ({
      text,
      changed: before !== null && was[index] !== text,
    }));
  };

export const invitationParts = (
  words: Words,
  dates: Dates,
  invitation: Invitation,
  before: Invitation | null,
  showFrom: boolean,
) => {
  const marked = marking(before);
  const already = new Set(before?.guests.map(({ email }) => email));

  return {
    lines: [
      ...marked((each) => whenLines(words, dates, each), invitation),
      ...marked((each) => repeatsLine(words, dates, each), invitation),
      ...marked(({ account }) => (showFrom ? [words.emailFrom({ who: account })] : []), invitation),
    ],
    under: [
      ...marked(({ place }) => (place === "" ? [] : [place]), invitation),
      ...marked(({ videoCall }) => (videoCall ? [words.invitationVideoCall] : []), invitation),
    ],
    guests: invitation.guests.map((guest) => ({
      ...guest,
      changed: before !== null && !already.has(guest.email),
    })),
    alsoTold:
      invitation.alsoTold.length === 0
        ? null
        : words.invitationAlsoTold({ who: invitation.alsoTold.map(nameOf).join(", ") }),
  };
};

export const invitedWords = (words: Words, { guests }: Invitation) => {
  const [first = "", second = "", ...others] = guests.map(nameOf);

  return second === ""
    ? words.invitationSentTo({ who: first })
    : others.length === 0
      ? words.invitationSentToTwo({ first, second })
      : words.invitationSentToOthers({ who: first, count: others.length + 1 });
};

export const initialOf = (guest: Guest) =>
  [...new Intl.Segmenter().segment(nameOf(guest))][0]?.segment.toLocaleUpperCase() ?? "";
