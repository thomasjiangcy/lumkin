import { Effect, Schema } from "effect";

import {
  type CalendarEvent,
  CantSchedule,
  changeEvent as change,
  createEvent as create,
  deleteEvent as remove,
  knownZone,
  listEvents as list,
  mostListed,
} from "#calendar/events.ts";
import { timesIn } from "#calendar/times.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const title = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(200));
const starts = Schema.String.annotate({
  description:
    "When it starts, in the owner's time zone, like 2026-12-25T15:00, or 2026-12-25 for all day. Check current_time first if they said something like tomorrow.",
});
const ends = "When it ends, written like starts. For all day, its last day.";
const place = Schema.Trim.annotate({ description: "Where it is." });
const notes = Schema.Trim.annotate({ description: "Anything else worth keeping with it." });
const id = Schema.Int.annotate({ description: "Its id, from list_events." });

const whose =
  "This is Lumkin's own calendar, apart from any connected service's. While a calendar service is connected, that's the owner's calendar, so use it through codemode instead unless they ask for this one.";

const told = <A, E, R>(effect: Effect.Effect<A, E | CantSchedule, R>) =>
  Effect.catch(effect, (error) =>
    error instanceof CantSchedule
      ? Effect.fail(new ToolFailed({ message: error.why }))
      : Effect.die(error),
  );

const line = (event: CalendarEvent, zone: string) =>
  [
    `${event.id}: ${event.title}, ${timesIn(event, zone)}`,
    ...(event.place === "" ? [] : [`at ${event.place}`]),
  ].join(", ") + (event.notes === "" ? "" : `. Notes: ${event.notes}`);

export const createEvent = makeTool({
  name: "create_event",
  description: `Adds an event to the owner's calendar. It doesn't remind them of it. ${whose}`,
  parameters: Schema.Struct({
    title,
    starts,
    ends: Schema.optionalKey(
      Schema.String.annotate({
        description: `${ends} Leave it out for an hour, or for one day.`,
      }),
    ),
    place: Schema.optionalKey(place),
    notes: Schema.optionalKey(notes),
  }),
  replay: "unsafe",
  run: (given) =>
    told(
      Effect.gen(function* () {
        const event = yield* create(given);

        return text(`Added ${line(event, yield* knownZone)}`);
      }),
    ),
});

export const listEvents = makeTool({
  name: "list_events",
  description: `Lists what's on the owner's calendar, soonest first, with each event's id. ${whose}`,
  parameters: Schema.Struct({
    from: Schema.optionalKey(
      Schema.String.annotate({
        description: "The first day to list, like 2026-12-25. Today if left out.",
      }),
    ),
    to: Schema.optionalKey(
      Schema.String.annotate({ description: "The last day to list. Leave it out for no end." }),
    ),
    search: Schema.optionalKey(
      Schema.String.annotate({
        description: "Words that must all be in its title, place or notes.",
      }),
    ),
  }),
  replay: "safe",
  execution: "parallel",
  run: (given) =>
    told(
      Effect.map(list(given), ({ zone, events, more }) =>
        text(
          events.length === 0
            ? "Nothing found."
            : [
                `Times are in ${zone}.`,
                ...events.map((event) => line(event, zone)),
                ...(more ? [`There are more than these ${mostListed}.`] : []),
              ].join("\n"),
        ),
      ),
    ),
});

export const changeEvent = makeTool({
  name: "change_event",
  description: `Changes an event on the owner's calendar. Give only what changes. Moving its start keeps how long it is. ${whose}`,
  parameters: Schema.Struct({
    id,
    title: Schema.optionalKey(title),
    starts: Schema.optionalKey(starts),
    ends: Schema.optionalKey(Schema.String.annotate({ description: ends })),
    place: Schema.optionalKey(place),
    notes: Schema.optionalKey(notes),
  }),
  replay: "safe",
  run: ({ id, ...given }) =>
    told(
      Effect.gen(function* () {
        const event = yield* change(id, given);

        return text(`Now ${line(event, yield* knownZone)}`);
      }),
    ),
});

export const deleteEvent = makeTool({
  name: "delete_event",
  description: `Deletes an event from the owner's calendar, when they ask. ${whose}`,
  parameters: Schema.Struct({ id }),
  replay: "unsafe",
  run: ({ id }) => Effect.map(told(remove(id)), (title) => text(`Deleted ${title}.`)),
});
