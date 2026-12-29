import { jsonLines, minute, weekday } from "#prompt/json-lines.ts";
import { untagged } from "#prompt/tag.ts";
import { eventsNote } from "#prompt/texts.ts";
import { timesIn } from "#calendar/times.ts";
import type { Occurrence } from "#calendar/rows.ts";
import type { Nook } from "#nooks/nooks.ts";
import { aboutHeldOffers, offersPart } from "#offers/instructions.ts";
import type { Unused } from "#offers/unused.ts";

const introduction =
  "You've never written to them by yourself. If you do now, also say in one short sentence that you look out for things they should know and speak up only when something matters, and that they can ask you to stop or tell you what to leave out.";

const introductionToAGroup =
  "You've never written here by yourself. If you do now, also say in one short sentence that you speak up here when something would help them, and that anyone here can ask you to stop.";

const longestNotes = 400;

const aboutNooks = `Each is a small page of theirs, with data of its own. When something new clearly belongs in one, read that nook with codemode first. If it isn't in there yet, you can offer to add it, but an offer alone never needs saying before the next set time. Don't offer what's already in there, and leave nooks alone that nothing new is about.

Where keep_up_to_date says so, they've asked you to do that without asking: add it yourself with codemode, once you've read that it isn't in there, and only what they described. If you can't tell what to put in, ask. Then tell them in one line what you added, which can wait for the next set time too. Never change anything else in a nook, and never say you have.`;

const nooksPart = (nooks: ReadonlyArray<Nook>, zone: string) => {
  const rows = nooks.flatMap(({ name, identifier, about, changedAt, keepUpdated }) =>
    changedAt === null
      ? []
      : [
          {
            name,
            in_scripts: identifier,
            for: about,
            page_changed: minute(changedAt, zone),
            keep_up_to_date: keepUpdated || undefined,
          },
        ],
  );

  return rows.length === 0
    ? []
    : [`# Their nooks\n\n${aboutNooks}\n\n${untagged(jsonLines(rows))}`];
};

interface Held {
  readonly heldAt: number;
  readonly offer: boolean;
  readonly text: string;
}

const opening = (id: string, now: number, zone: string) =>
  `It's time for automation ${id}. It's ${weekday(now, zone)} ${minute(now, zone)} in ${zone}.`;

const whyNow = (why: ReadonlyArray<string>) => `# Why you're looking now\n\n${why.join("\n")}`;

export const groupLookRequest = ({
  id,
  now,
  zone,
  instructions,
  why,
  first,
}: {
  readonly id: string;
  readonly now: number;
  readonly zone: string;
  readonly instructions: string;
  readonly why: ReadonlyArray<string>;
  readonly first: boolean;
}) =>
  [
    opening(id, now, zone),
    instructions,
    ...(first ? [introductionToAGroup] : []),
    whyNow(why),
  ].join("\n\n");

export const lookRequest = ({
  id,
  now,
  zone,
  instructions,
  why,
  atSetTime,
  next,
  held,
  events,
  nooks,
  unused,
  first,
}: {
  readonly id: string;
  readonly now: number;
  readonly zone: string;
  readonly instructions: string;
  readonly why: ReadonlyArray<string>;
  readonly atSetTime: boolean;
  readonly next: number;
  readonly held: ReadonlyArray<Held>;
  readonly events: ReadonlyArray<Occurrence>;
  readonly nooks: ReadonlyArray<Nook>;
  readonly unused: ReadonlyArray<Unused>;
  readonly first: boolean;
}) => {
  const nextTime = `${weekday(next, zone)} ${minute(next, zone)}`;
  const messages = jsonLines(
    held.map(({ heldAt, offer, text }) => ({
      at: minute(heldAt, zone),
      offer: offer || undefined,
      text,
    })),
  );

  return [
    opening(id, now, zone),
    instructions,
    ...(first ? [introduction] : []),
    whyNow(why),
    ...(atSetTime
      ? [
          `# The messages you held for now\n\nCheck whether each still matters, then send at most one message with everything worth telling. ${aboutHeldOffers}\n\n${untagged(messages)}`,
        ]
      : [
          `# When you'll look next\n\nYou'll look at everything again on ${nextTime}. Send a message now only if hearing it then would be too late. Hold anything else worth telling for then.`,
          ...(held.length === 0
            ? []
            : [`# The messages you've already held for then\n\n${untagged(messages)}`]),
        ]),
    `# Their calendar, today and tomorrow\n\n${eventsNote}\n\n${untagged(
      jsonLines(
        events.map((event) => ({
          id: event.id,
          title: event.title,
          when: timesIn(event, zone),
          place: event.place || undefined,
          notes: event.notes.slice(0, longestNotes) || undefined,
          repeats: event.rule ?? undefined,
          added_by: event.addedByName ?? undefined,
        })),
      ),
    )}`,
    ...nooksPart(nooks, zone),
    ...offersPart(unused),
  ].join("\n\n");
};
