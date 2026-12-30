import type * as Markdown from "@effect/ui/html/Markdown";

import type { LinkedNook, Tag } from "#external/channel.ts";
import { blocks, lines, parse, type Style } from "#external/format.ts";
import { type NookLink, withoutNookLinks } from "#external/nook-links.ts";
import { drawTags } from "#external/tags.ts";
import { tagOf } from "./addresses.ts";

const longest = 60_000;
const mostLinks = 3;

export const roomBesideButtons = 1000;

export interface Part {
  readonly text: string;
  readonly withButtons?: { readonly text: string; readonly links: ReadonlyArray<NookLink> };
}

const around = (mark: string, body: string) => {
  const inside = body.trim();

  return inside === "" ? body : body.replace(inside, () => `${mark}${inside}${mark}`);
};

const eachLine = (mark: string, body: string) =>
  body
    .split("\n")
    .map((line) => around(mark, line))
    .join("\n");

const marks = { b: "*", i: "_", s: "~", code: "`" } as const;

export const quoted = (text: string) => text.replaceAll(/^/gm, "> ");

const whatsApp: Style = {
  escape: (text) => text,
  lineBreak: "\n",
  tag: (name, body) => {
    switch (name) {
      case "pre":
        return `\`\`\`${body}\`\`\``;
      case "blockquote":
        return quoted(body);
      default:
        return eachLine(marks[name], body);
    }
  },
  link: (url, body) => (body === url ? url : `${body} (${url})`),
};

export const bold = (text: string) => eachLine(marks.b, text);

const joined = (pieces: ReadonlyArray<string>, between: string) =>
  pieces.reduce<Array<string>>((packed, piece) => {
    const last = packed.at(-1);

    if (last !== undefined && last.length + between.length + piece.length <= longest) {
      packed[packed.length - 1] = `${last}${between}${piece}`;
    } else {
      packed.push(piece);
    }
    return packed;
  }, []);

export const fitting = (text: string) =>
  text.length <= longest ? [text] : joined(lines(text), "\n");

const written = (nodes: ReadonlyArray<Markdown.Block>) =>
  joined(
    nodes.flatMap((node) => fitting(blocks(whatsApp, [node]))),
    "\n\n",
  ).filter((part) => part.trim() !== "");

const withButtonsFor = (
  nodes: ReadonlyArray<Markdown.Block>,
  nooks: ReadonlyArray<LinkedNook>,
): Pick<Part, "withButtons"> => {
  const { blocks: without, links } = withoutNookLinks(nodes, nooks);
  const text = written(without).join("\n\n") || links.map(({ name }) => name).join("\n");

  return links.length === 0 || links.length > mostLinks || text.length > roomBesideButtons
    ? {}
    : { withButtons: { text, links } };
};

export const parts = (
  markdown: string,
  tags: ReadonlyArray<Tag> = [],
  nooks: ReadonlyArray<LinkedNook> = [],
): ReadonlyArray<Part> => {
  const nodes = drawTags(parse(markdown), tags, ({ account }) => ({
    _tag: "Text",
    value: tagOf(account),
  }));

  const all = written(nodes);

  return all.map((text) => ({
    text,
    ...(all.length === 1 ? withButtonsFor(nodes, nooks) : {}),
  }));
};
