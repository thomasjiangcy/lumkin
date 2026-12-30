import type * as Markdown from "@effect/ui/html/Markdown";
import * as MarkdownParser from "@effect/ui/html/MarkdownParser";
import { Array as Arr, Option } from "effect";

type Tag = "b" | "i" | "s" | "code" | "pre" | "blockquote";

export interface Style {
  readonly escape: (text: string) => string;
  readonly lineBreak: string;
  readonly tag: (name: Tag, body: string, language?: string) => string;
  readonly link: (url: string, body: string) => string;
}

const longestLine = 800;

export const withInlines = (
  nodes: ReadonlyArray<Markdown.Block>,
  change: (content: ReadonlyArray<Markdown.Inline>) => ReadonlyArray<Markdown.Inline>,
): ReadonlyArray<Markdown.Block> => {
  const row = ({ cells, ...rest }: Markdown.TableRow): Markdown.TableRow => ({
    ...rest,
    cells: cells.map((cell) => ({ ...cell, content: change(cell.content) })),
  });

  return nodes.map((node) => {
    switch (node._tag) {
      case "Heading":
      case "Paragraph":
        return { ...node, content: change(node.content) };
      case "List":
        return {
          ...node,
          items: Arr.map(node.items, (item) => ({
            ...item,
            blocks: withInlines(item.blocks, change),
          })),
        };
      case "Blockquote":
      case "Island":
        return { ...node, blocks: withInlines(node.blocks, change) };
      case "Table":
        return { ...node, headerRow: row(node.headerRow), bodyRows: node.bodyRows.map(row) };
      default:
        return node;
    }
  });
};

export const inlines = (style: Style, nodes: ReadonlyArray<Markdown.Inline>): string =>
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

export const codeBlock = (style: Style, { value, language }: Markdown.CodeBlock) =>
  style.tag("pre", style.escape(value), Option.getOrUndefined(language));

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

export const blocks = (
  style: Style,
  nodes: ReadonlyArray<Markdown.Block>,
  between = "\n\n",
): string => nodes.map((node) => block(style, node)).join(between);

export const block = (style: Style, node: Markdown.Block): string => {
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

export const parse = (text: string): ReadonlyArray<Markdown.Block> => {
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
