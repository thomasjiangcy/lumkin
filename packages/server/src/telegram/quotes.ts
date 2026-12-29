import { Option, Schema } from "effect";

const Quoted = Schema.Struct({
  quote: Schema.Struct({
    text: Schema.String,
    rich_texts: Schema.optionalKey(Schema.Unknown),
  }),
});

const WithText = Schema.Struct({ text: Schema.Unknown });

const plainText = (rich: unknown): string => {
  if (typeof rich === "string") {
    return rich;
  }
  if (Array.isArray(rich)) {
    return rich.map(plainText).join("");
  }
  return Option.match(Schema.decodeUnknownOption(WithText)(rich), {
    onNone: () => "",
    onSome: ({ text }) => plainText(text),
  });
};

export const quoteIn = (message: Readonly<Record<string, unknown>>) =>
  Schema.decodeUnknownOption(Quoted)(message).pipe(
    Option.map(({ quote }) => (quote.text === "" ? plainText(quote.rich_texts) : quote.text)),
    Option.filter((quote) => quote.trim() !== ""),
    Option.getOrUndefined,
  );
