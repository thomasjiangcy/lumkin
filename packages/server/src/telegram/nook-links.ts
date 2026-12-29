import type * as Markdown from "@effect/ui/html/Markdown";
import { Array as Arr } from "effect";

import type { LinkedNook } from "#external/channel.ts";

export interface NookLink {
  readonly name: string;
  readonly text: string;
  readonly url: string;
}

const nookAt = (url: string, nooks: ReadonlyArray<LinkedNook>) =>
  nooks.find(
    (nook) =>
      url === nook.url || ["/", "?", "#"].some((next) => url.startsWith(`${nook.url}${next}`)),
  );

const wordsOf = (nodes: ReadonlyArray<Markdown.Inline>): string =>
  nodes
    .map((node) => ("content" in node ? wordsOf(node.content) : "value" in node ? node.value : " "))
    .join("");

const isOnlyNooks = (nodes: ReadonlyArray<Markdown.Inline>, nooks: ReadonlyArray<LinkedNook>) =>
  nodes.every((node) =>
    node._tag === "Link"
      ? nookAt(node.url, nooks) !== undefined
      : node._tag === "HardBreak" || (node._tag === "Text" && node.value.trim() === ""),
  );

export const withoutNookLinks = (
  nodes: ReadonlyArray<Markdown.Block>,
  nooks: ReadonlyArray<LinkedNook>,
) => {
  const links: Array<NookLink> = [];

  const inlines = (content: ReadonlyArray<Markdown.Inline>): ReadonlyArray<Markdown.Inline> =>
    content.flatMap((node) => {
      if (!("content" in node)) {
        return [node];
      }
      const nook = node._tag === "Link" ? nookAt(node.url, nooks) : undefined;

      if (node._tag !== "Link" || nook === undefined) {
        return [{ ...node, content: inlines(node.content) }];
      }
      const { name, opens } = nook;
      const said = wordsOf(node.content);
      const isBare = said === node.url;

      if (!links.some(({ url }) => url === node.url)) {
        links.push({ name, text: isBare || node.url === nook.url ? opens : said, url: node.url });
      }
      return isBare ? [{ _tag: "Text", value: name }] : node.content;
    });

  const row = ({ cells, ...rest }: Markdown.TableRow): Markdown.TableRow => ({
    ...rest,
    cells: cells.map((cell) => ({ ...cell, content: inlines(cell.content) })),
  });

  const block = (node: Markdown.Block): Markdown.Block => {
    switch (node._tag) {
      case "Heading":
      case "Paragraph":
        return { ...node, content: inlines(node.content) };
      case "List":
        return {
          ...node,
          items: Arr.map(node.items, (item) => ({ ...item, blocks: item.blocks.map(block) })),
        };
      case "Blockquote":
      case "Island":
        return { ...node, blocks: node.blocks.map(block) };
      case "Table":
        return { ...node, headerRow: row(node.headerRow), bodyRows: node.bodyRows.map(row) };
      default:
        return node;
    }
  };

  const blocks = nodes.flatMap((node) => {
    const without = block(node);

    return node._tag === "Paragraph" && isOnlyNooks(node.content, nooks) ? [] : [without];
  });

  return { blocks, links };
};
