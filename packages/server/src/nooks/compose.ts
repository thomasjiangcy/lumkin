import { Effect, Schema } from "effect";

import type { Words } from "@lumkin/nook/words.ts";
import { type Language, wordsIn } from "@lumkin/words/languages.ts";
import type { Look } from "./look.ts";
import { paletteOf } from "./palette.ts";
import { part } from "./parts.ts";
import { pairings } from "./typefaces.ts";

const AllIcons = Schema.fromJsonString(
  Schema.Record(
    Schema.String,
    Schema.Array(Schema.Tuple([Schema.String, Schema.Record(Schema.String, Schema.String)])),
  ),
);

const roundings = {
  soft: { corner: "1rem", control: ".75rem", add: "999px" },
  round: { corner: "1.5rem", control: "1.375rem", add: "999px" },
  sharp: { corner: ".25rem", control: ".1875rem", add: ".375rem" },
} as const;

const fontFace = Effect.fnUntraced(function* (face: {
  readonly family: string;
  readonly weight: string;
  readonly file: string;
}) {
  const font = yield* part(`fonts/${face.file}`);

  return `@font-face{font-family:"${face.family}";font-weight:${face.weight};src:url(data:font/woff2;base64,${font.toString("base64")})}`;
});

export const themeOf = Effect.fn("nooks.theme")(function* (look: Look) {
  const { head, body, weight, spacing, faces } = pairings[look.type];
  const { corner, control, add } = roundings[look.corners];
  const colours = Object.entries(paletteOf(look)).map(
    ([name, [light, dark]]) => `${name}:light-dark(${light},${dark})`,
  );
  const fonts = yield* Effect.forEach(faces, fontFace);

  return `${fonts.join("")}:root{${[
    ...colours,
    `--sans:"${body}",system-ui,sans-serif`,
    `--display:"${head}","${body}",system-ui,sans-serif`,
    `--head-weight:${weight}`,
    `--head-space:${spacing}`,
    `--corner:${corner}`,
    `--corner-control:${control}`,
    `--corner-add:${add}`,
  ].join(";")}}`;
});

const always = ["x", "chevron-right"];

const iconsIn = Effect.fnUntraced(function* (page: string) {
  const all = Schema.decodeUnknownSync(AllIcons)((yield* part("icons.json")).toString());
  const named = [...page.matchAll(/["'`]([a-z][a-z0-9-]*)["'`]/g)].map(([, name = ""]) => name);
  const begun = [...page.matchAll(/`([a-z][a-z0-9-]*-)\$\{/g)].flatMap(([, start = ""]) =>
    Object.keys(all).filter((name) => name.startsWith(start)),
  );

  return Object.fromEntries(
    [...new Set([...always, ...named, ...begun])].flatMap((name) =>
      Object.hasOwn(all, name) ? [[name, all[name]]] : [],
    ),
  );
});

const inScript = (code: string) =>
  code.replaceAll(/<(?=\/script[\s/>]|!--|script[\s/>])/gi, "\\x3C");
const inStyle = (css: string) => css.replaceAll(/<(?=\/style)/gi, "\\3C ");
const inText = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

const seal = `for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "WebTransport", "XSLTProcessor", "HTMLLinkElement"]) delete globalThis[name];
delete DOMImplementation.prototype.createDocument;
delete Element.prototype.setHTML;
delete ShadowRoot.prototype.setHTML;
delete Document.parseHTML;
{
  const { apply } = Reflect;
  const { toLowerCase, endsWith } = String.prototype;
  for (const [method, at] of [["createElement", 0], ["createElementNS", 1]]) {
    const make = Document.prototype[method];
    const value = function (...given) {
      const name = given[at] = "" + given[at];
      if (apply(endsWith, ":" + apply(toLowerCase, name, []), [":link"])) throw new Error("A nook can't use link elements.");
      return apply(make, this, given);
    };
    Object.defineProperty(Document.prototype, method, { value, writable: false, configurable: false });
  }
}`;

export const composePage = Effect.fn("nooks.composePage")(function* ({
  name,
  page,
  css,
  look,
  language,
}: {
  readonly name: string;
  readonly page: string;
  readonly css: string;
  readonly look: Look;
  readonly language: Language;
}) {
  const { nookPageClose, nookPageUndo, nookPageBroke, nookPageRetry, nookPageNoAnswer } =
    wordsIn[language];
  const words = {
    close: nookPageClose,
    undo: nookPageUndo,
    broke: nookPageBroke,
    retry: nookPageRetry,
    noAnswer: nookPageNoAnswer,
  } satisfies Words;
  const [base, parts, theme, icons] = yield* Effect.all([
    part("base.css"),
    part("parts.js"),
    themeOf(look),
    iconsIn(page),
  ]);
  const opening = `Nook.open({ icons: ${JSON.stringify(icons)}, words: ${JSON.stringify(words)},
page: (require, exports) => {
const module = { exports };
${page}
exports.default = module.exports.default;
} });`;

  return `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${inText(name)}</title>
<script>${seal}</script>
<style>${theme}</style>
<style>${inStyle(base.toString())}</style>
<style>${inStyle(css)}</style>
</head>
<body>
<script>${inScript(parts.toString())}</script>
<script>${inScript(opening)}</script>
</body>
</html>
`;
});
