import { jsonLines, minute, weekday } from "#prompt/json-lines.ts";
import { untagged } from "#prompt/tag.ts";
import { eventsNote } from "#prompt/texts.ts";
import { timesIn } from "#calendar/times.ts";
import type { Occurrence } from "#calendar/rows.ts";

const introduction =
  "You've never written to them by yourself. If you do now, also say in one short sentence that you look out for things they should know and speak up only when something matters, and that they can ask you to stop or tell you what to leave out.";

const longestNotes = 400;

interface Held {
  readonly heldAt: number;
  readonly text: string;
}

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
  readonly first: boolean;
}) => {
  const nextTime = `${weekday(next, zone)} ${minute(next, zone)}`;
  const messages = jsonLines(held.map(({ heldAt, text }) => ({ at: minute(heldAt, zone), text })));

  return [
    `It's time for automation ${id}. It's ${weekday(now, zone)} ${minute(now, zone)} in ${zone}.`,
    instructions,
    ...(first ? [introduction] : []),
    `# Why you're looking now\n\n${why.join("\n")}`,
    ...(atSetTime
      ? [
          `# The messages you held for now\n\nCheck whether each still matters, then send at most one message with everything worth telling.\n\n${untagged(messages)}`,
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
  ].join("\n\n");
};
