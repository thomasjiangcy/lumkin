import type * as Markdown from "@effect/ui/html/Markdown";
import * as MarkdownParser from "@effect/ui/html/MarkdownParser";
import { Option } from "effect";

import type { UpcomingEvent } from "@lumkin/api/events.ts";
import { type Language, wordsIn } from "@lumkin/words/languages.ts";
import { dateLocales } from "#words.ts";

export interface Part {
  readonly html: string;
  readonly plain: string;
}

interface Style {
  readonly escape: (text: string) => string;
  readonly tag: (name: string, body: string, attributes?: string) => string;
  readonly link: (url: string, body: string) => string;
}

export const sizeOf = (bytes: number) =>
  bytes < 1_000_000
    ? `${Math.max(1, Math.round(bytes / 1_000))} KB`
    : `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;

const limit = 4096;
const longestLine = 800;

export const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const html: Style = {
  escape,
  tag: (name, body, attributes = "") => `<${name}${attributes}>${body}</${name}>`,
  link: (url, body) => `<a href="${escape(url).replaceAll('"', "&quot;")}">${body}</a>`,
};

const plain: Style = {
  escape: (text) => text,
  tag: (_name, body) => body,
  link: (url, body) => (body === url ? url : `${body} (${url})`),
};

const inlines = (style: Style, nodes: ReadonlyArray<Markdown.Inline>): string =>
  nodes.map((node) => inline(style, node)).join("");

const inline = (style: Style, node: Markdown.Inline): string => {
  switch (node._tag) {
    case "Text":
      return style.escape(node.value);
    case "InlineCode":
      return style.tag("code", style.escape(node.value));
    case "HardBreak":
      return "\n";
    case "Emphasis":
      return style.tag("i", inlines(style, node.content));
    case "Strong":
      return style.tag("b", inlines(style, node.content));
    case "Strikethrough":
      return style.tag("s", inlines(style, node.content));
    case "Link":
      return style.link(node.url, inlines(style, node.content));
    case "Image":
      return style.link(node.url, style.escape(node.alt || node.url));
  }
};

const blocks = (style: Style, nodes: ReadonlyArray<Markdown.Block>, between = "\n\n"): string =>
  nodes.map((node) => block(style, node)).join(between);

const block = (style: Style, node: Markdown.Block): string => {
  switch (node._tag) {
    case "Heading":
      return style.tag("b", inlines(style, node.content));
    case "Paragraph":
      return inlines(style, node.content);
    case "CodeBlock":
      return style.tag(
        "pre",
        style.tag(
          "code",
          style.escape(node.value),
          Option.match(node.language, {
            onNone: () => "",
            onSome: (language) => ` class="language-${escape(language)}"`,
          }),
        ),
      );
    case "List": {
      const first = Option.getOrElse(node.startNumber, () => 1);

      return node.items
        .map((item, index) => {
          const marker = node.isOrdered ? `${first + index}.` : "•";

          return `${marker} ${blocks(style, item.blocks, "\n").replaceAll("\n", "\n   ")}`;
        })
        .join("\n");
    }
    case "Blockquote":
      return style.tag("blockquote", blocks(style, node.blocks));
    case "ThematicBreak":
      return "———";
    case "Table":
      return [node.headerRow, ...node.bodyRows]
        .map((row, index) => {
          const line = row.cells.map((cell) => inlines(style, cell.content)).join(" | ");

          return index === 0 ? style.tag("b", line) : line;
        })
        .join("\n");
    case "Island":
      return blocks(style, node.blocks);
  }
};

const parse = (text: string): ReadonlyArray<Markdown.Block> => {
  try {
    return MarkdownParser.parseMarkdown(text).blocks;
  } catch {
    return [{ _tag: "Paragraph", content: [{ _tag: "Text", value: text }] }];
  }
};

const lines = (text: string) =>
  text.split("\n").flatMap((line) => {
    const characters = Array.from(line);

    return Array.from({ length: Math.max(1, Math.ceil(characters.length / longestLine)) }, (_, i) =>
      characters.slice(i * longestLine, (i + 1) * longestLine).join(""),
    );
  });

const pack = (pieces: ReadonlyArray<Part>, between: string) =>
  pieces.reduce<Array<Part>>((packed, piece) => {
    const last = packed.at(-1);

    if (last !== undefined && last.html.length + between.length + piece.html.length <= limit) {
      packed[packed.length - 1] = {
        html: `${last.html}${between}${piece.html}`,
        plain: `${last.plain}${between}${piece.plain}`,
      };
    } else {
      packed.push(piece);
    }
    return packed;
  }, []);

export const parts = (markdown: string): ReadonlyArray<Part> =>
  pack(
    parse(markdown).flatMap((node) => {
      const part = { html: block(html, node), plain: block(plain, node) };

      return part.html.length <= limit
        ? [part]
        : pack(
            lines(part.plain).map((line) => ({ html: escape(line), plain: line })),
            "\n",
          );
    }),
    "\n\n",
  ).filter(({ plain }) => plain.trim() !== "");

const escaped = (words: string) => words.replace(/[\\`*_[\]<>#~|]/g, "\\$&");

export const headed = (name: string, text: string) =>
  name === "" ? `⏰ ${text}` : `⏰ **${escaped(name)}**${text === "" ? "" : `\n\n${text}`}`;

export const eventWords = (
  language: Language,
  { from, to, allDay, place }: typeof UpcomingEvent.Type,
  zone: string,
  now: number,
) => {
  const words = wordsIn[language];
  const at = (time: number) =>
    Temporal.Instant.fromEpochMilliseconds(time).toZonedDateTimeISO(zone);
  const clock = (time: number) => at(time).toPlainTime().toString({ smallestUnit: "minute" });
  const days = new Intl.DateTimeFormat(dateLocales[language], {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: zone,
  });
  const day = (time: number) => days.format(time);
  const [first, last] = [day(from), day(to - 1)];
  const starts = clock(from);
  const when = allDay
    ? first === last
      ? words.timesAllDay({ day: first })
      : words.timesRange({ from: first, to: last })
    : words.timesRange({
        from: first === day(now) ? starts : words.timesDayTime({ day: first, time: starts }),
        to: first === last ? clock(to) : words.timesDayTime({ day: day(to), time: clock(to) }),
      });

  return escaped(place === "" ? when : words.timesAtPlace({ when, place }));
};
