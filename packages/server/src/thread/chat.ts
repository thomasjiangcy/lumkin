import { Duration } from "effect";

import type { File, Text } from "@lumkin/api/content.ts";
import type { Said } from "@lumkin/api/events.ts";
import { type Event, wordsIn } from "./events.ts";

export const pause = Duration.toMillis("5 minutes");
export const mostMessages = 30;
const mostBefore = 6;
const mostCharacters = 8000;
const longest = 2000;
const longestToNote = 20_000;

export type Line = {
  readonly id: number;
  readonly threadId: string;
  readonly at: number;
  readonly from: string;
  readonly forwarded_from?: string;
  readonly text: string;
  readonly tools_used?: ReadonlyArray<string>;
};

const lumkin = "Lumkin";
const mostRecent = 30;

export const latestLines = <A extends { readonly text: string }>(lines: ReadonlyArray<A>) =>
  lines.filter(({ text }) => text !== "").slice(-mostRecent);

export const toSaid = (lines: ReadonlyArray<Line>): ReadonlyArray<typeof Said.Type> =>
  lines.map(({ at, from, forwarded_from, text }) => ({
    at,
    from,
    ...(forwarded_from === undefined ? {} : { forwardedFrom: forwarded_from }),
    text,
  }));

export const isPerson = ({ tools_used }: Line) => tools_used === undefined;

type Part = typeof Text.Type | typeof File.Type;

const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}…` : text);

const said = (parts: ReadonlyArray<Part>, most = longest) => {
  const files = parts.flatMap((part) =>
    part.type === "text" || wordsIn([part]) !== ""
      ? []
      : [`[file: ${part.name ?? part.mediaType}]`],
  );

  return cut([wordsIn(parts), ...files].filter(Boolean).join("\n"), most);
};

export const linesIn = (
  events: ReadonlyArray<Event>,
  ownersName: string,
  longestFromPeople = longest,
) => {
  const lines: Array<Line> = [];
  const names = new Map<string, string>();
  let used = new Set<string>();

  const reply = ({ seq, threadId, createdAt }: Event, text: string) => {
    lines.push({
      id: seq,
      threadId,
      at: createdAt,
      from: lumkin,
      text,
      tools_used: [...used],
    });
    used = new Set();
  };

  for (const event of events) {
    switch (event.type) {
      case "input": {
        const { authorName, automationId, forwardedFrom, corrects, receivedAt, content } =
          event.data;

        if (automationId === undefined) {
          lines.push({
            id: event.seq,
            threadId: event.threadId,
            at: receivedAt,
            from: authorName ?? ownersName,
            ...(forwardedFrom === undefined ? {} : { forwarded_from: forwardedFrom }),
            text: `${corrects === undefined ? "" : "[edited an earlier message to] "}${said(content, longestFromPeople)}`,
          });
        }
        break;
      }
      case "reacted": {
        const { authorName, to, reaction, receivedAt } = event.data;

        if (reaction !== undefined && to.text !== undefined) {
          lines.push({
            id: event.seq,
            threadId: event.threadId,
            at: receivedAt,
            from: authorName ?? ownersName,
            text: `[reacted ${reaction} to] ${to.text}`,
          });
        }
        break;
      }
      case "tool-started":
        names.set(event.data.toolCallId, event.data.name);
        break;
      case "tool-finished": {
        const name = names.get(event.data.toolCallId);

        if (name !== undefined && !event.data.isError) {
          used.add(name);
        }
        break;
      }
      case "model-responded": {
        const { content, stopReason } = event.data;
        const text = said(content.flatMap((part) => (part.type === "text" ? [part] : [])));

        if (text !== "" && stopReason !== "error") {
          reply(event, text);
        }
        break;
      }
      case "sent":
        lines.push({
          id: event.seq,
          threadId: event.threadId,
          at: event.createdAt,
          from: lumkin,
          text: said(event.data.content),
          tools_used: [],
        });
        break;
      case "turn-finished":
        if (used.size > 0) {
          reply(event, "");
        }
        break;
    }
  }

  return lines;
};

export const nextStretch = (
  events: ReadonlyArray<Event>,
  ownersName: string,
  thread: string,
  upTo: number,
) => {
  const lines = linesIn(events, ownersName, longestToNote);
  const start = lines.findIndex(({ id, threadId }) => threadId === thread && id > upTo);

  if (start === -1) {
    return undefined;
  }
  const fresh = lines.slice(start);
  let people = 0;
  let characters = 0;
  const end = fresh.findIndex((line, index) => {
    if (!isPerson(line)) {
      return false;
    }
    const paused = people > 0 && line.at - (fresh[index - 1]?.at ?? line.at) > pause;
    people += 1;
    characters += line.text.length;

    return paused || people > mostMessages || (people > 1 && characters > mostCharacters);
  });
  const messages = end === -1 ? fresh : fresh.slice(0, end);

  return {
    before: lines
      .slice(Math.max(0, start - mostBefore), start)
      .map((line) => ({ ...line, text: cut(line.text, longest) })),
    messages,
    people: messages.filter(isPerson),
    upTo: messages.at(-1)?.id ?? upTo,
  };
};
