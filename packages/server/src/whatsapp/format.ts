import type { Tag } from "#external/channel.ts";
import { blocks, lines, parse, type Style } from "#external/format.ts";
import { drawTags } from "#external/tags.ts";
import { tagOf } from "./addresses.ts";

const longest = 60_000;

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

export const parts = (markdown: string, tags: ReadonlyArray<Tag> = []) => {
  const nodes = drawTags(parse(markdown), tags, ({ account }) => ({
    _tag: "Text",
    value: tagOf(account),
  }));

  return joined(
    nodes.flatMap((node) => fitting(blocks(whatsApp, [node]))),
    "\n\n",
  ).filter((part) => part.trim() !== "");
};
