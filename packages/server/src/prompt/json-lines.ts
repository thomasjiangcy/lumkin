import { DateTime } from "effect";

import type { Line } from "#thread/chat.ts";

export const jsonLines = (lines: ReadonlyArray<object>) =>
  lines.length === 0 ? "none" : lines.map((line) => JSON.stringify(line)).join("\n");

export const minute = (time: number, zone: string) =>
  DateTime.formatIsoOffset(DateTime.setZoneNamedUnsafe(DateTime.makeUnsafe(time), zone))
    .slice(0, 16)
    .replace("T", " ");

export const weekday = (time: number, zone: string) =>
  new Intl.DateTimeFormat("en", { weekday: "long", timeZone: zone }).format(time);

export const chatLines = (lines: ReadonlyArray<Line>, zone: string) =>
  jsonLines(
    lines.map(({ id, at, from, forwarded_from, text, tools_used }) => ({
      id,
      at: minute(at, zone),
      from,
      forwarded_from,
      text,
      tools_used,
    })),
  );
