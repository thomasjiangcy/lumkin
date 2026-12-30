import { DateTime } from "effect";

import { onOneLine } from "#prompt/tag.ts";
import type { Asked, Gathering } from "./channel.ts";

interface Point {
  readonly latitude: number;
  readonly longitude: number;
}

const at = ({ latitude, longitude }: Point) => `${latitude}, ${longitude}`;

const listed = (...details: ReadonlyArray<string>) =>
  details
    .map(onOneLine)
    .filter((detail) => detail !== "")
    .join(", ");

export const quoted = (text: string) => `"${onOneLine(text)}"`;

export const placeSaid = (point: Point, ...about: ReadonlyArray<string>) =>
  `a place: ${listed(...about)} (${at(point)})`;

export const locationSaid = (point: Point, metres: number, live: boolean) => {
  const within = metres > 0 ? `, within ${Math.ceil(metres)} m` : "";

  return live
    ? `a live location, which started at ${at(point)}${within}`
    : `a location: ${at(point)}${within}`;
};

export const contactSaid = (name: string, ...phones: ReadonlyArray<string>) =>
  `a contact: ${listed(name, ...phones)}`;

const minute = (at: number) =>
  `${DateTime.formatIso(DateTime.makeUnsafe(at)).slice(0, 16).replace("T", " ")} UTC`;

const eventSaid = ({ name, description, place, from, to, cancelled }: Gathering) =>
  [
    `${cancelled ? "a cancelled event" : "an event"}: ${quoted(name)}`,
    ...(from === undefined ? [] : [`from ${minute(from)}`]),
    ...(to === undefined ? [] : [`to ${minute(to)}`]),
    ...(place ? [`at ${onOneLine(place)}`] : []),
    ...(description ? [`with the note ${quoted(description)}`] : []),
  ].join(", ");

export const askedSaid = (asked: Asked) =>
  asked.kind === "event"
    ? eventSaid(asked)
    : `a poll: ${quoted(asked.question)} with the options ${asked.options.map(quoted).join(", ")}`;
