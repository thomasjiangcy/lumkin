import { Schema } from "effect";

const Forms = Schema.Struct({
  zero: Schema.optionalKey(Schema.NonEmptyString),
  one: Schema.optionalKey(Schema.NonEmptyString),
  two: Schema.optionalKey(Schema.NonEmptyString),
  few: Schema.optionalKey(Schema.NonEmptyString),
  many: Schema.optionalKey(Schema.NonEmptyString),
  other: Schema.NonEmptyString,
});
const Words = Schema.Record(Schema.String, Schema.Union([Schema.NonEmptyString, Forms]));
const Languages = Schema.Record(Schema.String, Schema.fromJsonString(Words));

type Words = typeof Words.Type;
type Message = Words[string];

interface Sources {
  readonly en: string;
  readonly translations: Readonly<Record<string, string>>;
  readonly inTheApp: ReadonlyArray<string>;
}

const gap = /\{(\w+)\}/g;

const gapsIn = (text: string) => [...new Set([...text.matchAll(gap)].map(([, name = ""]) => name))];

const gapsOf = (message: Message) => gapsIn(typeof message === "string" ? message : message.other);

const camel = (text: string) =>
  text.replace(/[.-](\w)/g, (_, first: string) => first.toUpperCase());

const formsIn = (language: string): ReadonlyArray<string> =>
  new Intl.PluralRules(language).resolvedOptions().pluralCategories;

const problemsIn = (language: string, words: Words, en: Words) =>
  Object.entries(words).flatMap(([key, message]) => {
    const source = en[key];

    if (source === undefined) {
      return [`${language}.json has ${key}, which en.json doesn't`];
    }
    const plural = typeof message !== "string";
    const wants = new Set([...gapsOf(source), ...(plural ? ["count"] : [])]);

    return Object.entries(plural ? message : { "": message }).flatMap(([form, text]) => {
      const has = gapsIn(text);

      return [
        ...(form === "" || formsIn(language).includes(form) ? [] : ["is never used"]),
        ...[...wants].filter((name) => !has.includes(name)).map((name) => `lacks {${name}}`),
        ...has.filter((name) => !wants.has(name)).map((name) => `has an unknown {${name}}`),
      ].map((problem) => `${key}${form && ` (${form})`} in ${language}.json ${problem}`);
    });
  });

const read = (sources: Sources) => {
  const { en = {}, ...translations } = Schema.decodeUnknownSync(Languages, {
    onExcessProperty: "error",
  })({ en: sources.en, ...sources.translations });
  const others = Object.entries(translations).map(([language, words]) => ({ language, words }));
  const problems = [{ language: "en", words: en }, ...others].flatMap(({ language, words }) =>
    problemsIn(language, words, en),
  );

  if (problems.length > 0) {
    throw new Error(problems.join("\n"));
  }
  return { en, others };
};

const quoted = (text: string) =>
  gapsIn(text).length === 0
    ? JSON.stringify(text)
    : `\`${text.replace(/[\\`]|\$(?=\{)/g, "\\$&").replace(gap, "${$1}")}\``;

const typescript = (language: string, words: Words, en: Words) => {
  const source = language === "en";
  const complete = Object.keys(en).every((key) => words[key] !== undefined);
  const plurals = Object.values(words).some((message) => typeof message !== "string");
  const lines = Object.entries(en).map(([key, english]) => {
    const message = words[key];

    if (message === undefined) {
      return `  ${camel(key)}: en.${camel(key)},`;
    }
    const names = gapsOf(english);
    const types = names.map(
      (name) => `readonly ${name}: ${name === "count" ? "number" : "string"}`,
    );
    const text =
      typeof message === "string"
        ? quoted(message)
        : `plural(count, { ${Object.entries(message)
            .map(([form, said]) => `${form}: ${quoted(said)}`)
            .join(", ")} })`;
    const said =
      names.length === 0 ? text : `({ ${names.join(", ")} }: { ${types.join("; ")} }) => ${text}`;

    return `  ${camel(key)}: ${said},`;
  });

  return `${[
    ...(source
      ? []
      : [
          complete
            ? 'import type { Words } from "./en.ts";'
            : 'import { en, type Words } from "./en.ts";',
        ]),
    ...(plurals
      ? ['import { pluralIn } from "./plural.ts";', "", `const plural = pluralIn("${language}");`]
      : []),
    "",
    `export const ${camel(language)}${source ? "" : ": Words"} = {`,
    ...lines,
    "};",
    ...(source ? ["", "export type Words = typeof en;"] : []),
  ]
    .join("\n")
    .trimStart()}\n`;
};

const localized = (message: Message, names: ReadonlyArray<string>) => {
  const unit = (text: string) => ({
    stringUnit: {
      state: "translated",
      value: (names.length === 0 ? text : text.replaceAll("%", "%%")).replace(
        gap,
        (_, name: string) =>
          `%${names.indexOf(name) + 1}$(${name})${name === "count" ? "lld" : "@"}`,
      ),
    },
  });

  return typeof message === "string"
    ? unit(message)
    : {
        variations: {
          plural: Object.fromEntries(
            Object.entries(message).map(([form, text]) => [form, unit(text)]),
          ),
        },
      };
};

const permissions: Readonly<Record<string, string>> = {
  "permissions.camera": "NSCameraUsageDescription",
  "permissions.microphone": "NSMicrophoneUsageDescription",
  "permissions.savePhotos": "NSPhotoLibraryAddUsageDescription",
};

const permissionsOnMac: Readonly<Record<string, string>> = {
  "permissions.microphoneOnMac": "NSMicrophoneUsageDescription",
};

const shownByThePhone: Readonly<Record<string, string>> = {
  "notifications.new": "notifications.new",
};

const catalog = (
  en: Words,
  others: ReadonlyArray<{ readonly language: string; readonly words: Words }>,
  names: Readonly<Record<string, string>>,
) => {
  const strings = Object.fromEntries(
    Object.entries(names).flatMap(([key, name]) => {
      const english = en[key];

      if (english === undefined) {
        return [];
      }
      const gaps = gapsOf(english);
      const localizations = [{ language: "en", words: en }, ...others].map(
        ({ language, words }) => [language, localized(words[key] ?? english, gaps)],
      );

      return [
        [name, { extractionState: "manual", localizations: Object.fromEntries(localizations) }],
      ];
    }),
  );

  return `${JSON.stringify({ sourceLanguage: "en", strings, version: "1.1" }, null, 2)}\n`;
};

export const filesFor = (sources: Sources): Readonly<Record<string, string>> => {
  const { en, others } = read(sources);
  const inTheApp = others.filter(({ language }) => sources.inTheApp.includes(language));

  const sameNames = Object.fromEntries(Object.keys(en).map((key) => [key, key]));

  return Object.fromEntries([
    ...[{ language: "en", words: en }, ...others].map(({ language, words }) => [
      `words/src/${language.toLowerCase()}.ts`,
      typescript(language, words, en),
    ]),
    ["ios/Shared/Words/Words.xcstrings", catalog(en, inTheApp, sameNames)],
    ["ios/Lumkin/Words/InfoPlist.xcstrings", catalog(en, inTheApp, permissions)],
    ["mac/Lumkin/Words/InfoPlist.xcstrings", catalog(en, inTheApp, permissionsOnMac)],
    ["ios/Lumkin/Words/Localizable.xcstrings", catalog(en, inTheApp, shownByThePhone)],
  ]);
};

export const untranslated = (sources: Sources) => {
  const { en, others } = read(sources);

  return others.flatMap(({ language, words }) =>
    Object.keys(en).flatMap((key) => {
      const message = words[key];
      const missing =
        message === undefined
          ? [key]
          : typeof message === "string"
            ? []
            : formsIn(language)
                .filter((form) => !Object.hasOwn(message, form))
                .map((form) => `${key} (${form})`);

      return missing.map((each) => `${each} in ${language}.json`);
    }),
  );
};
