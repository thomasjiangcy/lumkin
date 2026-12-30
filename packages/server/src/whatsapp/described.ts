import { Option, Schema } from "effect";

import type { Asked } from "#external/channel.ts";
import { askedSaid, contactSaid, locationSaid, placeSaid } from "#external/described.ts";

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
  selectableOptionsCount: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
});

const seconds = Schema.optionalKey(
  Schema.NullOr(Schema.Union([Schema.Finite, Schema.FiniteFromString])),
);

const Event = Schema.Struct({
  name: Schema.String,
  description: text,
  location: Schema.optionalKey(Schema.NullOr(Schema.Struct({ name: text, address: text }))),
  startTime: seconds,
  endTime: seconds,
  isCanceled: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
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

const pollAsked = ({ name, options, selectableOptionsCount }: typeof Poll.Type): Asked => ({
  kind: "poll",
  question: name,
  options: options.map(({ optionName }) => optionName),
  several: selectableOptionsCount !== 1,
});

const eventAsked = (sent: typeof Event.Type): Asked => {
  const { name, description, location, startTime, endTime, isCanceled } = sent;
  const place = [location?.name, location?.address].filter(Boolean).join(", ");

  return {
    kind: "event",
    name,
    cancelled: isCanceled === true,
    ...(description ? { description } : {}),
    ...(place === "" ? {} : { place }),
    ...(startTime ? { from: startTime * 1000 } : {}),
    ...(endTime ? { to: endTime * 1000 } : {}),
  };
};

const inPoll = (sent: unknown) => Option.map(Schema.decodeUnknownOption(Poll)(sent), pollAsked);

const inEvent = (sent: unknown) => Option.map(Schema.decodeUnknownOption(Event)(sent), eventAsked);

const asking: Readonly<Record<string, (sent: unknown) => Option.Option<Asked>>> = {
  pollCreationMessage: inPoll,
  pollCreationMessageV2: inPoll,
  pollCreationMessageV3: inPoll,
  eventMessage: inEvent,
};

export const askedIn = (kind: string, sent: unknown) => asking[kind]?.(sent) ?? Option.none();

const askedWords =
  (asked: (sent: unknown) => Option.Option<Asked>, otherwise: string) => (sent: unknown) =>
    Option.match(asked(sent), { onNone: () => otherwise, onSome: askedSaid });

const poll = askedWords(inPoll, "a poll");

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
  eventMessage: askedWords(inEvent, "an event"),
};

export const described = (kind: string, sent: unknown) => kinds[kind]?.(sent);
