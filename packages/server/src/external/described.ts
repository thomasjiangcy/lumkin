import { onOneLine } from "#prompt/tag.ts";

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

const quoted = (text: string) => `"${onOneLine(text)}"`;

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

export const pollSaid = (question: string, options: ReadonlyArray<string>) =>
  `a poll: ${quoted(question)} with the options ${options.map(quoted).join(", ")}`;
