import { Schema } from "effect";
import { convert } from "html-to-text";
import addressparser from "nodemailer/lib/addressparser";

export const Body = Schema.Struct({
  attachmentId: Schema.optionalKey(Schema.String),
  data: Schema.optionalKey(Schema.Uint8ArrayFromBase64Url),
});

const own = {
  partId: Schema.optionalKey(Schema.String),
  filename: Schema.optionalKey(Schema.String),
  mimeType: Schema.optionalKey(Schema.String),
  headers: Schema.optionalKey(
    Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
  ),
  body: Schema.optionalKey(Body),
};
const Own = Schema.Struct(own);

interface Part extends Schema.Schema.Type<typeof Own> {
  readonly parts?: ReadonlyArray<Part>;
}

interface EncodedPart extends Schema.Codec.Encoded<typeof Own> {
  readonly parts?: ReadonlyArray<EncodedPart>;
}

const Part = Schema.Struct({
  ...own,
  parts: Schema.optionalKey(
    Schema.Array(Schema.suspend((): Schema.Codec<Part, EncodedPart> => Part)),
  ),
});

export const Message = Schema.Struct({
  id: Schema.String,
  threadId: Schema.String,
  snippet: Schema.optionalKey(Schema.String),
  labelIds: Schema.optionalKey(Schema.Array(Schema.String)),
  internalDate: Schema.optionalKey(Schema.FiniteFromString),
  payload: Schema.optionalKey(Part),
});
export type Message = typeof Message.Type;

export const partsOf = ({ payload }: Message): ReadonlyArray<Part> => {
  const within = (part: Part): ReadonlyArray<Part> => [part, ...(part.parts ?? []).flatMap(within)];

  return payload === undefined ? [] : within(payload);
};

export const headerOf = ({ payload }: Message, wanted: string) =>
  payload?.headers?.find(({ name }) => name.toLowerCase() === wanted.toLowerCase())?.value ?? "";

export const peopleIn = (message: Message, header: string) =>
  addressparser(headerOf(message, header), { flatten: true }).map(({ name, address }) => ({
    address,
    shown: name === "" ? address : address === "" ? name : `${name} <${address}>`,
  }));

const bodiesOf = (message: Message, type: string) =>
  partsOf(message)
    .filter(({ mimeType, filename = "" }) => mimeType === type && filename === "")
    .map(({ body }) => new TextDecoder().decode(body?.data))
    .join("\n")
    .trim();

export const htmlOf = (message: Message) => bodiesOf(message, "text/html");

const padding = /(?:[^\S\n]*(?:\u00ad|\u034f|[\u200b-\u200f]|\ufeff)){3,}/gu;

export const toText = (html: string) =>
  convert(html, {
    wordwrap: false,
    selectors: [
      { selector: "img", format: "skip" },
      { selector: "a", options: { hideLinkHrefIfSameAsText: true } },
      ...["h1", "h2", "h3", "h4", "h5", "h6"].map((selector) => ({
        selector,
        options: { uppercase: false },
      })),
    ],
  })
    .replace(padding, " ")
    .replace(/[^\S\n]+$/gmu, "")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();

export const textOf = (message: Message) => {
  const plain = bodiesOf(message, "text/plain");

  return plain === "" ? toText(htmlOf(message)) : plain;
};

export const filesIn = (message: Message) =>
  partsOf(message).flatMap(({ filename = "", mimeType = "", partId }) =>
    filename === "" || partId === undefined
      ? []
      : [{ id: `${message.id}/${partId}`, name: filename, type: mimeType }],
  );

const putAway = new Set(["DRAFT", "SPAM", "TRASH"]);

export const isShown = ({ labelIds = [] }: Message) => !labelIds.some((id) => putAway.has(id));
