import { type Markdown, MarkdownParser } from "@effect/ui/html";

const parsed = new Map<string, Markdown.Document>();
export const documentOf = (text: string) => {
  let document = parsed.get(text);
  if (document === undefined) {
    try {
      document = MarkdownParser.parseMarkdown(text);
    } catch {
      document = MarkdownParser.parseMarkdown("");
    }
    parsed.set(text, document);
  }
  return document;
};

const plainInline = (inline: Markdown.Inline): string => {
  switch (inline._tag) {
    case "Text":
    case "InlineCode":
      return inline.value;
    case "HardBreak":
      return " ";
    case "Image":
      return inline.alt;
    default:
      return inline.content.map(plainInline).join("");
  }
};

const plainBlock = (block: Markdown.Block): ReadonlyArray<string> => {
  switch (block._tag) {
    case "Heading":
    case "Paragraph":
      return [block.content.map(plainInline).join("")];
    case "CodeBlock":
      return [block.value];
    case "List":
      return block.items.flatMap((item) => item.blocks.flatMap(plainBlock));
    case "Blockquote":
    case "Island":
      return block.blocks.flatMap(plainBlock);
    case "Table":
      return [block.headerRow, ...block.bodyRows].map((row) =>
        row.cells.map((cell) => cell.content.map(plainInline).join("")).join(" "),
      );
    case "ThematicBreak":
      return [];
  }
};

const previewLength = 200;

export const plainOf = (text: string) => {
  const blocks = documentOf(text).blocks;
  const plain = (blocks.length === 0 ? text : blocks.flatMap(plainBlock).join(" "))
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > previewLength ? `${plain.slice(0, previewLength - 1)}…` : plain;
};
