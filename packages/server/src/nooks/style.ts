const drawnSymbols = /[©®™✓✔☀-★]/gu;

export const usesEmoji = (text: string) =>
  /\p{Extended_Pictographic}/u.test(text.replaceAll(drawnSymbols, ""));

const ownColours = /--[\w-]+\s*:\s*light-dark\([^;}]+/g;

export const problemsInStyles = (css: string) => {
  const raw = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(/i.exec(
    css.replaceAll(ownColours, ""),
  );

  return [
    ...(raw === null
      ? []
      : [
          `page.css uses ${raw[0]} directly. Use the palette, or make it a variable with light-dark(#light, #dark).`,
        ]),
    ...(/@import|url\(\s*["']?(?:https?:)?\/\//i.test(css)
      ? ["page.css loads something from the network, which is blocked."]
      : []),
    ...(/font-family|font\s*:[^;]*["'][A-Z]/.test(css)
      ? ["page.css sets a font by name. Use var(--display) or var(--sans)."]
      : []),
    ...(usesEmoji(css) ? ["page.css uses emoji. Draw it, or use an Icon."] : []),
  ];
};
