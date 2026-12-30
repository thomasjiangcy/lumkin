import type * as Markdown from "@effect/ui/html/Markdown";
import { Option } from "effect";

import { block, blocks, codeBlock, inlines, lines, parse, type Style } from "#external/format.ts";
import type { LinkedNook, Tag } from "#external/channel.ts";
import { drawTags } from "#external/tags.ts";
import { type NookLink, withoutNookLinks } from "#external/nook-links.ts";

const profile = "tg://user?id=";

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

export const limit = 4096;

export const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const tag = (name: string, body: string, attributes = "") =>
  `<${name}${attributes}>${body}</${name}>`;

const code = (body: string, language?: string) =>
  tag(
    "pre",
    tag("code", body, language === undefined ? "" : ` class="language-${escape(language)}"`),
  );

const html: Style = {
  escape,
  lineBreak: "\n",
  tag: (name, body, language) => (name === "pre" ? code(body, language) : tag(name, body)),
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
  link: (url, body) => (body === url ? url : url.startsWith(profile) ? body : `${body} (${url})`),
};

const richTable = ({ alignments, headerRow, bodyRows }: Markdown.Table) => {
  const row = (name: "th" | "td", { cells }: Markdown.TableRow) =>
    tag(
      "tr",
      alignments
        .map((alignment, column) =>
          tag(
            name,
            inlines(rich, cells[column]?.content ?? []),
            ` align="${alignment === "None" ? "left" : alignment.toLowerCase()}"`,
          ),
        )
        .join(""),
    );

  return tag(
    "table",
    [row("th", headerRow), ...bodyRows.map((each) => row("td", each))].join(""),
    " bordered striped",
  );
};

const richBlocks = (nodes: ReadonlyArray<Markdown.Block>): string => nodes.map(richBlock).join("");

const richBlock = (node: Markdown.Block): string => {
  switch (node._tag) {
    case "Heading":
      return tag(`h${node.level}`, inlines(rich, node.content));
    case "Paragraph":
      return tag("p", inlines(rich, node.content));
    case "CodeBlock":
      return codeBlock(html, node);
    case "List":
      return tag(
        node.isOrdered ? "ol" : "ul",
        node.items.map((item) => tag("li", richBlocks(item.blocks))).join(""),
        Option.match(node.startNumber, {
          onNone: () => "",
          onSome: (first) => ` start="${first}"`,
        }),
      );
    case "Blockquote":
      return tag("blockquote", richBlocks(node.blocks));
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

const read = (markdown: string, tags: ReadonlyArray<Tag>) =>
  drawTags(parse(markdown), tags, ({ written, account }) => ({
    _tag: "Link",
    url: `${profile}${account}`,
    title: Option.none(),
    content: [{ _tag: "Text", value: written }],
  }));

export const parts = (
  markdown: string,
  nooks: ReadonlyArray<LinkedNook> = [],
  tags: ReadonlyArray<Tag> = [],
  room = limit,
): ReadonlyArray<Part> => packed(read(markdown, tags), nooks, room);

export const withTable = (
  markdown: string,
  nooks: ReadonlyArray<LinkedNook> = [],
  tags: ReadonlyArray<Tag> = [],
): Option.Option<Rich> => {
  const nodes = read(markdown, tags);

  return hasTable(nodes)
    ? Option.some({
        rich: richBlocks(nodes),
        instead: packed(nodes, nooks),
        ...buttonsFor(nodes, nooks, richBlocks),
      })
    : Option.none();
};
