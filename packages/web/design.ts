import { Schema } from "effect";
import { parse } from "effect/encoding/Yaml";

const Values = Schema.Record(Schema.String, Schema.String);

const Design = Schema.Struct({
  colors: Schema.Struct({ light: Values, dark: Values }),
  fonts: Values,
  text: Values,
  leading: Schema.Record(Schema.String, Schema.Finite),
  space: Values,
  corners: Values,
  shadows: Values,
  durations: Values,
  curves: Values,
});

const named = (prefix: string, values: Readonly<Record<string, string | number>>) =>
  Object.entries(values).map(([name, value]) => [`--${prefix}${name}`, String(value)] as const);

export const designIn = (document: string) => {
  const [, values = ""] = document.split(/^---$/m);
  const { colors, ...design } = Schema.decodeUnknownSync(Design)(parse(values));
  const { light, dark } = colors;

  return {
    ...design,
    colors: Object.keys({ ...light, ...dark }).map((name) => {
      const [day, night] = [light[name], dark[name]];

      if (day === undefined || night === undefined) {
        throw new Error(`${name} needs a value in both light and dark.`);
      }
      return { name, day, night };
    }),
  };
};

export const tokensIn = (document: string): ReadonlyArray<readonly [string, string]> => {
  const design = designIn(document);

  return [
    ...design.colors.map(
      ({ name, day, night }) =>
        [`--${name}`, day === night ? day : `light-dark(${day}, ${night})`] as const,
    ),
    ...named("font-", design.fonts),
    ...named("text-", design.text),
    ...named("leading-", design.leading),
    ...named("space-", design.space),
    ...named("corner-", design.corners),
    ...named(
      "",
      Object.fromEntries(
        Object.entries(design.shadows).map(([name, value]) => [
          name,
          value.replaceAll(/\{([\w-]+)\}/g, "var(--$1)"),
        ]),
      ),
    ),
    ...named("time-", design.durations),
    ...named("", design.curves),
  ];
};

const dependsOnTheme = ([name, value]: readonly [string, string]) =>
  /light-dark\(|var\(/.test(value) && !name.startsWith("--flame");

const declared = (tokens: ReturnType<typeof tokensIn>) =>
  tokens.map(([name, value]) => `  ${name}: ${value};`).join("\n");

export const stylesheet = (tokens: ReturnType<typeof tokensIn>) =>
  `:root {
  color-scheme: light dark;

${declared(tokens)}
}

:root [data-theme] {
${declared(tokens.filter(dependsOnTheme))}
}

[data-theme="light"] {
  color-scheme: light;
}

[data-theme="dark"] {
  color-scheme: dark;
}
`;

const rules = [
  {
    what: /(?<!calc\([^;]*)(?<![\w.-])-?(?!0(?:rem|em|px)|[12]px)[\d.]+(?:rem|em|px)\b/,
    in: /^(padding|margin|gap|row-gap|column-gap)/,
    use: "a space, such as var(--space-8)",
  },
  {
    what: /#[\da-f]{3,8}\b|\b(?:rgb|hsl|oklch|color-mix|light-dark)\(/i,
    in: /./,
    use: "a colour from DESIGN.md",
  },
  {
    what: /^(?!var\(--text-|inherit$|16px$|[\d.]+em$)/,
    in: /^font-size$/,
    use: "a text size, such as var(--text-small)",
  },
  { what: /^(?!400$|500$|600$|inherit$)/, in: /^font-weight$/, use: "400, 500 or 600" },
  {
    what: /^(?!(?:(?:var\(--corner-[\w-]+\)|calc\(var\(--corner-.+\)|0|50%|inherit)(?: |$))+$)/,
    in: /^border(-\w+)*-radius$/,
    use: "a corner, such as var(--corner-control)",
  },
  {
    what: /(?<![\w.-])(?!0m?s|1ms)[\d.]+m?s\b/,
    in: /^(transition|animation)|^--/,
    use: "a duration, such as var(--time-change)",
  },
  {
    what: /cubic-bezier\(|(?<![\w-])ease(-in|-out|-in-out)?(?![\w-])/,
    in: /^(transition|animation)|^--/,
    use: "var(--ease)",
  },
];

const blocksIn = (css: string) => {
  const open = [{ selector: "", set: new Map<string, string>() }];
  const closed: typeof open = [];

  for (const [, text = "", end] of css.matchAll(/([^;{}]*)([;{}])/g)) {
    const [, property, value] = /^\s*([\w-]+)\s*:\s*([\s\S]+)$/.exec(text) ?? [];

    if (end !== "{" && property !== undefined && value !== undefined) {
      open.at(-1)?.set.set(property, value.replaceAll(/\s+/g, " ").trim());
    }
    if (end === "{") {
      open.push({ selector: text.trim(), set: new Map() });
    }
    if (end === "}") {
      closed.push(...open.splice(-1));
    }
  }
  return closed;
};

export const problemsIn = (css: string, known: ReadonlySet<string>) =>
  blocksIn(css).flatMap(({ selector, set }) => [
    ...[...set].flatMap(([property, value]) => [
      ...rules
        .filter((rule) => rule.in.test(property) && rule.what.test(value))
        .map(({ use }) => `${property}: ${value} should use ${use}.`),
      ...[...value.matchAll(/var\((--[\w-]+)/g)].flatMap(([, name = ""]) =>
        known.has(name) ? [] : [`${property}: ${value} uses ${name}, which doesn't exist.`],
      ),
    ]),
    ...(set.get("color") === "var(--ink-3)" &&
    (set.has("font-size") || selector.includes("::placeholder"))
      ? [
          `color: var(--ink-3) is too faint for words. Use var(${selector.includes("::placeholder") ? "--placeholder" : "--ink-2"}).`,
        ]
      : []),
  ]);
