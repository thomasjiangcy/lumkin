const drawnSymbols = /[©®™✓✔☀-★]/gu;

export const usesEmoji = (text: string) =>
  /\p{Extended_Pictographic}/u.test(text.replaceAll(drawnSymbols, ""));

const ownColours = /--[\w-]+\s*:\s*light-dark\([^;}]+/g;
const notStyles = /\/\*[\s\S]*?\*\/|"[^"\n]*"|'[^'\n]*'|url\([^)]*\)/gi;
const declared = /([\w-]+)\s*:([^;{}]*)(?=[;}]|$)/g;
const written = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\(/i;
const coloured = /color|background|border|outline|shadow|fill|stroke/i;
const named =
  /(?<![-\w])(?:white|black|gr[ae]y|silver|red|green|blue|yellow|orange|purple|pink|brown|navy|teal|gold|beige|ivory|maroon|olive|lime|aqua|cyan|magenta|fuchsia|indigo|violet|crimson|coral|salmon|tomato|khaki|tan|turquoise|(?:light|dark|medium|pale|deep|hot)[a-z]+)(?![-\w(])/i;

const colourWritten = (css: string) =>
  [...css.replaceAll(notStyles, " ").replaceAll(ownColours, "").matchAll(declared)]
    .map(
      ([, property = "", value = ""]) =>
        written.exec(value)?.[0] ?? (coloured.test(property) ? named.exec(value)?.[0] : undefined),
    )
    .find((colour) => colour !== undefined);

const fontNamed =
  /font-family\s*:(?!\s*(?:var\(--(?:display|sans)\)|inherit)\s*(?:!important\s*)?(?:[;}]|$))|font\s*:[^;]*["'][A-Z]/;

export const problemsInStyles = (css: string) => {
  const raw = colourWritten(css);

  return [
    ...(raw === undefined
      ? []
      : [
          `page.css uses ${raw} directly. Use the palette, or make it a variable with light-dark(#light, #dark).`,
        ]),
    ...(/@import|url\(\s*["']?(?:https?:)?\/\//i.test(css)
      ? ["page.css loads something from the network, which is blocked."]
      : []),
    ...(fontNamed.test(css)
      ? ["page.css sets a font by name. Use var(--display) or var(--sans)."]
      : []),
    ...(usesEmoji(css) ? ["page.css uses emoji. Draw it, or use an Icon."] : []),
  ];
};
