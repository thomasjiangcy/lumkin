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
