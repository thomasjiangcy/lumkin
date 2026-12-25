import { Schema } from "effect";

const Plural = Schema.Struct({ one: Schema.String, other: Schema.String });
const Words = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Union([Schema.String, Plural])),
);

type Words = typeof Words.Type;
type Message = Words[string];

const gap = /\{(\w+)\}/g;

const gapsIn = (message: Message) => {
  const text = typeof message === "string" ? message : `${message.one}${message.other}`;

  return [...new Set([...text.matchAll(gap)].map(([, name = ""]) => name))];
};

const nameOf = (key: string) => key.replace(/\.(\w)/g, (_, first: string) => first.toUpperCase());

const typescript = (words: Words) => {
  const quoted = (text: string) =>
    gapsIn(text).length === 0
      ? JSON.stringify(text)
      : `\`${text.replace(/[\\`]|\$(?=\{)/g, "\\$&").replace(gap, "${$1}")}\``;

  const lines = Object.entries(words).map(([key, message]) => {
    const names = gapsIn(message);
    const types = names.map(
      (name) => `readonly ${name}: ${name === "count" ? "number" : "string"}`,
    );
    const text =
      typeof message === "string"
        ? quoted(message)
        : `plural.select(count) === "one" ? ${quoted(message.one)} : ${quoted(message.other)}`;
    const said =
      names.length === 0 ? text : `({ ${names.join(", ")} }: { ${types.join("; ")} }) => ${text}`;

    return `export const ${nameOf(key)} = ${said};`;
  });

  return `${['const plural = new Intl.PluralRules("en");', "", ...lines].join("\n")}\n`;
};

const catalog = (words: Words) => {
  const unit = (text: string, names: ReadonlyArray<string>) => ({
    stringUnit: {
      state: "translated",
      value: (names.length === 0 ? text : text.replaceAll("%", "%%")).replace(
        gap,
        (_, name: string) =>
          `%${names.indexOf(name) + 1}$(${name})${name === "count" ? "lld" : "@"}`,
      ),
    },
  });

  const strings = Object.fromEntries(
    Object.entries(words).map(([key, message]) => {
      const names = gapsIn(message);

      return [
        key,
        {
          extractionState: "manual",
          localizations: {
            en:
              typeof message === "string"
                ? unit(message, names)
                : {
                    variations: {
                      plural: { one: unit(message.one, names), other: unit(message.other, names) },
                    },
                  },
          },
        },
      ];
    }),
  );

  return `${JSON.stringify({ sourceLanguage: "en", strings, version: "1.1" }, null, 2)}\n`;
};

export const filesFor = (json: string) => {
  const words = Schema.decodeUnknownSync(Words)(json);

  return {
    "words/src/en.ts": typescript(words),
    "ios/Lumkin/Words/Words.xcstrings": catalog(words),
  };
};
