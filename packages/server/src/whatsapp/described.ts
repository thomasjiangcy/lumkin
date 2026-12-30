import { Option, Schema } from "effect";

import { contactSaid, locationSaid, placeSaid, pollSaid } from "#external/described.ts";

const Point = {
  degreesLatitude: Schema.Finite,
  degreesLongitude: Schema.Finite,
};

const text = Schema.optionalKey(Schema.NullOr(Schema.String));

const Location = Schema.Struct({
  ...Point,
  name: text,
  address: text,
  accuracyInMeters: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
});

const Contact = Schema.Struct({ displayName: Schema.String, vcard: text });

const Contacts = Schema.Struct({ contacts: Schema.Array(Contact) });

const Poll = Schema.Struct({
  name: Schema.String,
  options: Schema.Array(Schema.Struct({ optionName: Schema.String })),
});

const Audio = Schema.Struct({ ptt: Schema.Literal(true) });

const phonesIn = (vcard: string) =>
  Array.from(vcard.matchAll(/^(?:item\d+\.)?TEL[^:\n]*:(.+)$/gim), ([, phone = ""]) =>
    phone.trim(),
  );

const contactWords = ({ displayName, vcard }: typeof Contact.Type) =>
  contactSaid(displayName, ...phonesIn(vcard ?? ""));

const locationWords =
  (live: boolean) =>
  ({
    degreesLatitude: latitude,
    degreesLongitude: longitude,
    name,
    address,
    accuracyInMeters: metres,
  }: typeof Location.Type) =>
    name || address
      ? placeSaid({ latitude, longitude }, name ?? "", address ?? "")
      : locationSaid({ latitude, longitude }, metres ?? 0, live);

const reading =
  <S extends Schema.ConstraintDecoder<unknown>>(
    schema: S,
    words: (sent: S["Type"]) => string,
    otherwise: string,
  ) =>
  (sent: unknown) =>
    Option.match(Schema.decodeUnknownOption(schema)(sent), {
      onNone: () => otherwise,
      onSome: words,
    });

const always = (words: string) => () => words;

const poll = reading(
  Poll,
  ({ name, options }) =>
    pollSaid(
      name,
      options.map(({ optionName }) => optionName),
    ),
  "a poll",
);

const kinds: Readonly<Record<string, (sent: unknown) => string>> = {
  imageMessage: always("a photo"),
  videoMessage: always("a video"),
  ptvMessage: always("a video message"),
  audioMessage: reading(Audio, always("a voice message"), "an audio file"),
  documentMessage: always("a file"),
  stickerMessage: always("a sticker"),
  lottieStickerMessage: always("a sticker"),
  locationMessage: reading(Location, locationWords(false), "a location"),
  liveLocationMessage: reading(Location, locationWords(true), "a live location"),
  contactMessage: reading(Contact, contactWords, "a contact"),
  contactsArrayMessage: reading(
    Contacts,
    ({ contacts }) => contacts.map(contactWords).join("; "),
    "contacts",
  ),
  pollCreationMessage: poll,
  pollCreationMessageV2: poll,
  pollCreationMessageV3: poll,
};

export const described = (kind: string, sent: unknown) => kinds[kind]?.(sent);
