import { Option, Schema } from "effect";

import type { Asked } from "#external/channel.ts";
import { contactSaid, locationSaid, placeSaid, askedSaid } from "#external/described.ts";

const Point = Schema.Struct({ latitude: Schema.Finite, longitude: Schema.Finite });

const Place = Schema.Struct({
  venue: Schema.Struct({ location: Point, title: Schema.String, address: Schema.String }),
});

const Location = Schema.Struct({
  location: Schema.Struct({
    ...Point.fields,
    horizontal_accuracy: Schema.optionalKey(Schema.Finite),
    live_period: Schema.optionalKey(Schema.Finite),
  }),
});

const Contact = Schema.Struct({
  contact: Schema.Struct({
    phone_number: Schema.String,
    first_name: Schema.String,
    last_name: Schema.optionalKey(Schema.String),
  }),
});

const Poll = Schema.Struct({
  poll: Schema.Struct({
    question: Schema.String,
    options: Schema.Array(Schema.Struct({ text: Schema.String })),
    allows_multiple_answers: Schema.optionalKey(Schema.Boolean),
  }),
});

const Described = Schema.Union([Place, Location, Contact, Poll]);

const asked = ({ poll }: typeof Poll.Type): Asked => ({
  kind: "poll",
  question: poll.question,
  options: poll.options.map(({ text }) => text),
  several: poll.allows_multiple_answers === true,
});

export const askedIn = (message: Readonly<Record<string, unknown>>) =>
  Option.map(Schema.decodeUnknownOption(Poll)(message), asked);

const words = (sent: typeof Described.Type) => {
  if ("venue" in sent) {
    const { title, address, location } = sent.venue;

    return placeSaid(location, title, address);
  }
  if ("location" in sent) {
    const { horizontal_accuracy: metres = 0, live_period: live, ...point } = sent.location;

    return locationSaid(point, metres, live !== undefined);
  }
  if ("contact" in sent) {
    const { first_name: first, last_name: last = "", phone_number: phone } = sent.contact;

    return contactSaid(`${first} ${last}`, phone);
  }
  return askedSaid(asked(sent));
};

export const described = (message: Readonly<Record<string, unknown>>) =>
  Option.map(Schema.decodeUnknownOption(Described)(message), words);

const kinds: ReadonlyArray<readonly [string, string]> = [
  ["photo", "a photo"],
  ["video", "a video"],
  ["video_note", "a video message"],
  ["voice", "a voice message"],
  ["audio", "an audio file"],
  ["animation", "a GIF"],
  ["document", "a file"],
  ["sticker", "a sticker"],
  ["venue", "a place"],
  ["location", "a location"],
  ["contact", "a contact"],
  ["poll", "a poll"],
  ["dice", "a dice roll"],
];

export const whatIsIn = (message: Readonly<Record<string, unknown>>) =>
  Option.getOrElse(described(message), () => kinds.find(([key]) => key in message)?.[1]);
