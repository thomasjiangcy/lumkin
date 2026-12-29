import type * as Markdown from "@effect/ui/html/Markdown";
import * as MarkdownParser from "@effect/ui/html/MarkdownParser";
import { Option } from "effect";

import type { LinkedNook } from "#external/channel.ts";
import { type NookLink, withoutNookLinks } from "./nook-links.ts";

export interface WithButtons {
  readonly html: string;
  readonly links: ReadonlyArray<NookLink>;
}

export interface Part {
  readonly html: string;
  readonly plain: string;
  readonly withButtons?: WithButtons;
}

export interface Rich {
  readonly rich: string;
  readonly withButtons?: WithButtons;
  readonly instead: ReadonlyArray<Part>;
}

interface Style {
  readonly escape: (text: string) => string;
  readonly lineBreak: string;
  readonly tag: (name: string, body: string, attributes?: string) => string;
  readonly link: (url: string, body: string) => string;
}

export const limit = 4096;
const longestLine = 800;

export const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const html: Style = {
  escape,
  lineBreak: "\n",
  tag: (name, body, attributes = "") => `<${name}${attributes}>${body}</${name}>`,
  link: (url, body) => `<a href="${escape(url).replaceAll('"', "&quot;")}">${body}</a>`,
};

const rich: Style = {
  ...html,
  escape: (text) => escape(text).replaceAll("\n", "<br>"),
  lineBreak: "<br>",
};

const plain: Style = {
  escape: (text) => text,
  lineBreak: "\n",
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
      return style.lineBreak;
    case "Emphasis":
      return style.tag("i", inlines(style, node.content));
    case "Strong":
      return style.tag("b", inlines(style, node.content));
    case "Strikethrough":
      return style.tag("s", inlines(style, node.content));
    case "Link": {
      const body = inlines(style, node.content);

      return style.escape(node.url) === `mailto:${body}` ? body : style.link(node.url, body);
    }
    case "Image":
      return style.link(node.url, style.escape(node.alt || node.url));
  }
};

const codeBlock = (style: Style, { value, language }: Markdown.CodeBlock) =>
  style.tag(
    "pre",
    style.tag(
      "code",
      style.escape(value),
      Option.match(language, {
        onNone: () => "",
        onSome: (name) => ` class="language-${escape(name)}"`,
      }),
    ),
  );

const labelledRows = (style: Style, { headerRow, bodyRows }: Markdown.Table) => {
  const labels = headerRow.cells.map(({ content }) => inlines(style, content));

  if (bodyRows.length === 0) {
    return style.tag("b", labels.filter((label) => label !== "").join(", "));
  }
  return bodyRows
    .map(({ cells }) =>
      cells
        .flatMap(({ content }, column) => {
          const value = inlines(style, content);
          const label = labels[column] ?? "";
          const line = label === "" ? value : `${label}: ${value}`;

          return value === "" ? [] : [column === 0 ? style.tag("b", line) : line];
        })
        .join("\n"),
    )
    .join("\n\n");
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
      return codeBlock(style, node);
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
      return labelledRows(style, node);
    case "Island":
      return blocks(style, node.blocks);
  }
};

const richTable = ({ alignments, headerRow, bodyRows }: Markdown.Table) => {
  const row = (name: "th" | "td", { cells }: Markdown.TableRow) =>
    rich.tag(
      "tr",
      alignments
        .map((alignment, column) =>
          rich.tag(
            name,
            inlines(rich, cells[column]?.content ?? []),
            ` align="${alignment === "None" ? "left" : alignment.toLowerCase()}"`,
          ),
        )
        .join(""),
    );

  return rich.tag(
    "table",
    [row("th", headerRow), ...bodyRows.map((each) => row("td", each))].join(""),
    " bordered striped",
  );
};

const richBlocks = (nodes: ReadonlyArray<Markdown.Block>): string => nodes.map(richBlock).join("");

const richBlock = (node: Markdown.Block): string => {
  switch (node._tag) {
    case "Heading":
      return rich.tag(`h${node.level}`, inlines(rich, node.content));
    case "Paragraph":
      return rich.tag("p", inlines(rich, node.content));
    case "CodeBlock":
      return codeBlock(html, node);
    case "List":
      return rich.tag(
        node.isOrdered ? "ol" : "ul",
        node.items.map((item) => rich.tag("li", richBlocks(item.blocks))).join(""),
        Option.match(node.startNumber, {
          onNone: () => "",
          onSome: (first) => ` start="${first}"`,
        }),
      );
    case "Blockquote":
      return rich.tag("blockquote", richBlocks(node.blocks));
    case "ThematicBreak":
      return "<hr/>";
    case "Table":
      return richTable(node);
    case "Island":
      return richBlocks(node.blocks);
  }
};

const hasTable = (nodes: ReadonlyArray<Markdown.Block>): boolean =>
  nodes.some((node) => {
    switch (node._tag) {
      case "Table":
        return true;
      case "List":
        return node.items.some((item) => hasTable(item.blocks));
      case "Blockquote":
      case "Island":
        return hasTable(node.blocks);
      default:
        return false;
    }
  });

const parse = (text: string): ReadonlyArray<Markdown.Block> => {
  try {
    return MarkdownParser.parseMarkdown(text).blocks;
  } catch {
    return [{ _tag: "Paragraph", content: [{ _tag: "Text", value: text }] }];
  }
};

export const lines = (text: string) =>
  text.split("\n").flatMap((line) => {
    const characters = Array.from(line);

    return Array.from({ length: Math.max(1, Math.ceil(characters.length / longestLine)) }, (_, i) =>
      characters.slice(i * longestLine, (i + 1) * longestLine).join(""),
    );
  });

const withButtonsIn = (first: Part, second: Part, between: string): Pick<Part, "withButtons"> => {
  if (first.withButtons === undefined && second.withButtons === undefined) {
    return {};
  }
  const both = [first, second].map(({ html, withButtons }) => withButtons ?? { html, links: [] });

  return {
    withButtons: {
      html: both
        .map(({ html }) => html)
        .filter((each) => each !== "")
        .join(between),
      links: [
        ...new Map(both.flatMap(({ links }) => links.map((link) => [link.url, link]))).values(),
      ],
    },
  };
};

export const pack = (pieces: ReadonlyArray<Part>, between: string, room = limit) =>
  pieces.reduce<Array<Part>>((packed, piece) => {
    const last = packed.at(-1);

    if (last !== undefined && last.html.length + between.length + piece.html.length <= room) {
      packed[packed.length - 1] = {
        html: `${last.html}${between}${piece.html}`,
        plain: `${last.plain}${between}${piece.plain}`,
        ...withButtonsIn(last, piece, between),
      };
    } else {
      packed.push(piece);
    }
    return packed;
  }, []);

const buttonsFor = (
  nodes: ReadonlyArray<Markdown.Block>,
  nooks: ReadonlyArray<LinkedNook>,
  write: (nodes: ReadonlyArray<Markdown.Block>) => string,
): Pick<Part, "withButtons"> => {
  const { blocks: without, links } = withoutNookLinks(nodes, nooks);

  return links.length === 0 ? {} : { withButtons: { html: write(without), links } };
};

const packed = (
  nodes: ReadonlyArray<Markdown.Block>,
  nooks: ReadonlyArray<LinkedNook>,
  room = limit,
): ReadonlyArray<Part> =>
  pack(
    nodes.flatMap((node) => {
      const part = {
        html: block(html, node),
        plain: block(plain, node),
        ...buttonsFor([node], nooks, (without) => blocks(html, without)),
      };

      return part.html.length <= room
        ? [part]
        : pack(
            lines(part.plain).map((line) => ({ html: escape(line), plain: line })),
            "\n",
            room,
          );
    }),
    "\n\n",
    room,
  ).filter(({ plain }) => plain.trim() !== "");

export const parts = (
  markdown: string,
  nooks: ReadonlyArray<LinkedNook> = [],
  room = limit,
): ReadonlyArray<Part> => packed(parse(markdown), nooks, room);

export const withTable = (
  markdown: string,
  nooks: ReadonlyArray<LinkedNook> = [],
): Option.Option<Rich> => {
  const nodes = parse(markdown);

  return hasTable(nodes)
    ? Option.some({
        rich: richBlocks(nodes),
        instead: packed(nodes, nooks),
        ...buttonsFor(nodes, nooks, richBlocks),
      })
    : Option.none();
};
