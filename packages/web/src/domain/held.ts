import type { Held as HeldSchema } from "@lumkin/api/held.ts";
import { words } from "#words.ts";

export type Held = typeof HeldSchema.Type;
type Email = Held["action"];

export const latestHeld = (...reads: ReadonlyArray<ReadonlyArray<Held>>): ReadonlyArray<Held> => {
  const latest = new Map<string, Held>();

  for (const held of reads.flat()) {
    const known = latest.get(held.id);

    if (known === undefined || held.changedAt >= known.changedAt) {
      latest.set(held.id, held);
    }
  }
  return [...latest.values()];
};

const over: ReadonlySet<Held["state"]> = new Set(["done", "dropped", "unsure", "replaced"]);

export const isOver = ({ state }: Held) => over.has(state);

export const foldedWords = ({ state, action }: Held) => {
  const [first = "", ...others] = [...action.to, ...action.cc, ...action.bcc];

  switch (state) {
    case "dropped":
      return words.emailDiscarded;
    case "unsure":
      return words.emailUnsure;
    case "replaced":
      return words.emailEarlierVersion;
    default:
      return others.length === 0
        ? words.emailSentTo({ who: first })
        : words.emailSentToOthers({ who: first, count: others.length });
  }
};

interface Line {
  readonly text: string;
  readonly changed: boolean;
}

export const linesOf = (
  email: Email,
  before: Email | null,
  showFrom: boolean,
): ReadonlyArray<Line> => {
  const line = (
    said: (gaps: { readonly who: string }) => string,
    of: (email: Email) => ReadonlyArray<string>,
  ) => {
    const who = of(email).join(", ");

    return who === ""
      ? []
      : [{ text: said({ who }), changed: before !== null && who !== of(before).join(", ") }];
  };

  return [
    ...line(words.emailTo, ({ to }) => to),
    ...line(words.emailCopyTo, ({ cc }) => cc),
    ...line(words.emailHiddenCopyTo, ({ bcc }) => bcc),
    ...(showFrom ? line(words.emailFrom, ({ account }) => [account]) : []),
  ];
};

interface Paragraph {
  readonly pieces: ReadonlyArray<Line>;
  readonly changed: boolean;
}

const paragraphsIn = (text: string) =>
  text
    .replaceAll("\r\n", "\n")
    .split(/\n[^\S\n]*\n+/)
    .filter((paragraph) => paragraph.trim() !== "");

const sentences = new Intl.Segmenter(undefined, { granularity: "sentence" });

const sentencesIn = (paragraph: string) =>
  [...sentences.segment(paragraph)].flatMap(({ segment }) => {
    const sentence = segment.trimEnd();

    return [sentence, segment.slice(sentence.length)].filter((part) => part !== "");
  });

const sameFrom = (one: ReadonlyArray<string>, other: ReadonlyArray<string>) => {
  const differs = one.findIndex((paragraph, index) => paragraph !== other[index]);

  return differs === -1 ? one.length : differs;
};

const mostToMark = 2;

export const written = (
  text: string,
  before: string | null,
): { readonly paragraphs: ReadonlyArray<Paragraph>; readonly littleChanged: boolean } => {
  const now = paragraphsIn(text);
  const was = before === null ? [] : paragraphsIn(before);
  const start = sameFrom(now, was);
  const end = sameFrom(now.slice(start).toReversed(), was.slice(start).toReversed());
  const changed = now.slice(start, now.length - end);
  const gone = was.slice(start, was.length - end);
  const littleChanged =
    before !== null &&
    changed.length > 0 &&
    changed.length <= mostToMark &&
    changed.length < now.length &&
    gone.length <= changed.length;
  const said = new Set(gone.flatMap(sentencesIn));

  return {
    littleChanged,
    paragraphs: now.map((paragraph, index) => {
      if (!littleChanged || index < start || index >= now.length - end) {
        return { pieces: [{ text: paragraph, changed: false }], changed: false };
      }
      const pieces = sentencesIn(paragraph).map((sentence) => ({
        text: sentence,
        changed: sentence.trim() !== "" && !said.has(sentence),
      }));

      return {
        pieces: pieces.some((piece) => piece.changed)
          ? pieces
          : [{ text: paragraph, changed: !gone.includes(paragraph) }],
        changed: true,
      };
    }),
  };
};
