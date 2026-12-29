import { Option, Schema } from "effect";

import { onOneLine } from "#prompt/tag.ts";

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
  }),
});

const Described = Schema.Union([Place, Location, Contact, Poll]);

const at = ({ latitude, longitude }: typeof Point.Type) => `${latitude}, ${longitude}`;

const listed = (...details: ReadonlyArray<string>) =>
  details
    .map(onOneLine)
    .filter((detail) => detail !== "")
    .join(", ");

const quoted = (text: string) => `"${onOneLine(text)}"`;

const words = (sent: typeof Described.Type) => {
  if ("venue" in sent) {
    const { title, address, location } = sent.venue;

    return `a place: ${listed(title, address)} (${at(location)})`;
  }
  if ("location" in sent) {
    const { horizontal_accuracy: metres = 0, live_period: live, ...point } = sent.location;
    const within = metres > 0 ? `, within ${Math.ceil(metres)} m` : "";

    return live === undefined
      ? `a location: ${at(point)}${within}`
      : `a live location, which started at ${at(point)}${within}`;
  }
  if ("contact" in sent) {
    const { first_name: first, last_name: last = "", phone_number: phone } = sent.contact;

    return `a contact: ${listed(`${first} ${last}`, phone)}`;
  }
  const { question, options } = sent.poll;

  return `a poll: ${quoted(question)} with the options ${options.map(({ text }) => quoted(text)).join(", ")}`;
};

export const described = (message: Readonly<Record<string, unknown>>) =>
  Option.map(Schema.decodeUnknownOption(Described)(message), words);

export const kinds: ReadonlyArray<readonly [string, string]> = [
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

export const captionOf = (message: Readonly<Record<string, unknown>>) =>
  typeof message.caption === "string" ? message.caption : "";

export const said = (message: Readonly<Record<string, unknown>>) => {
  const caption = captionOf(message);
  const kind = Option.getOrElse(
    described(message),
    () => kinds.find(([key]) => key in message)?.[1] ?? "a message Lumkin can't read yet",
  );

  return `[sent ${kind}]${caption === "" ? "" : ` ${caption}`}`;
};
