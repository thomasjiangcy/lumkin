import { escaped } from "./markdown.ts";

export type Said =
  | string
  | { readonly bold: string }
  | { readonly link: string; readonly text: string }
  | { readonly address: string };

export type Text = ReadonlyArray<Said>;

export type Button =
  | { readonly text: string; readonly press: string }
  | { readonly text: string; readonly url: string }
  | { readonly text: string; readonly copy: string };

export interface Card {
  readonly text: Text;
  readonly buttons: ReadonlyArray<ReadonlyArray<Button>>;
  readonly withoutLinks?: Text;
}

export const saying = (...text: Text): Card => ({ text, buttons: [] });

const plain = (said: Said) =>
  typeof said === "string"
    ? said
    : "bold" in said
      ? said.bold
      : "address" in said
        ? said.address
        : said.text;

export const plainText = ({ text }: Card) => text.map(plain).join("");

export const asMarkdown = (card: Card) =>
  [
    escaped(plainText(card)),
    ...card.buttons
      .flat()
      .flatMap((button) =>
        "url" in button
          ? [`[${escaped(button.text)}](${button.url})`]
          : "copy" in button
            ? [button.copy]
            : [],
      ),
  ].join("\n\n");

const mark = "\u0000";

export const worded = (say: (put: (said: Said) => string) => string): Text => {
  const placed: Array<Said> = [];
  const said = say((each) => `${mark}${placed.push(each) - 1}${mark}`);

  return said
    .split(mark)
    .flatMap((part, index) =>
      index % 2 === 1 ? placed.slice(Number(part), Number(part) + 1) : part === "" ? [] : [part],
    );
};
