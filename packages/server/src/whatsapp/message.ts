import { Option, Schema } from "effect";

import type { Message, Sender, Tag } from "#external/channel.ts";
import {
  isGroup,
  isSelf,
  personIn,
  phoneIn,
  type Self,
  tagOf,
  withoutDevice,
} from "./addresses.ts";
import { askedIn, described } from "./described.ts";
import { fileIn } from "./files.ts";
import type { Quoted } from "./whatsapp.ts";

const text = Schema.optionalKey(Schema.NullOr(Schema.String));

export const Content = Schema.Record(Schema.String, Schema.Unknown);

const time = Schema.optionalKey(
  Schema.NullOr(Schema.Union([Schema.Finite, Schema.FiniteFromString])),
);

export const Payload = Schema.Struct({
  key: Schema.Struct({
    id: Schema.String,
    remoteJid: Schema.String,
    remoteJidAlt: text,
    participant: text,
    participantAlt: text,
    fromMe: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  }),
  message: Content,
  messageTimestamp: time,
  editedAt: time,
  pushName: text,
});

export const handle = "@Lumkin";

const Wrapped = Schema.Struct({ message: Content });

const Captioned = Schema.Struct({ text, caption: text });

const About = Schema.Struct({
  contextInfo: Schema.Struct({
    stanzaId: text,
    participant: text,
    quotedMessage: Schema.optionalKey(Schema.NullOr(Content)),
    mentionedJid: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
    isForwarded: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
    expiration: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  }),
});

const wrappers = [
  "ephemeralMessage",
  "viewOnceMessage",
  "viewOnceMessageV2",
  "viewOnceMessageV2Extension",
  "documentWithCaptionMessage",
  "groupMentionedMessage",
  "lottieStickerMessage",
  "editedMessage",
];

const saysNothing = new Set([
  "messageContextInfo",
  "albumMessage",
  "associatedChildMessage",
  "senderKeyDistributionMessage",
  "protocolMessage",
  "reactionMessage",
  "encReactionMessage",
  "encCommentMessage",
  "encEventResponseMessage",
  "secretEncryptedMessage",
  "pollUpdateMessage",
  "messageHistoryBundle",
  "messageHistoryNotice",
  "keepInChatMessage",
  "pinInChatMessage",
  "templateButtonReplyMessage",
]);

export const contentIn = (message: typeof Content.Type): typeof Content.Type => {
  const inside = wrappers
    .map((wrapper) => Schema.decodeUnknownOption(Wrapped)(message[wrapper]))
    .find(Option.isSome);

  return inside === undefined ? message : contentIn(inside.value.message);
};

interface Found {
  readonly sent: unknown;
  readonly said: Pick<Message, "text" | "enclosed">;
}

const saidIn = (message: typeof Content.Type): Option.Option<Found> => {
  const content = contentIn(message);
  const kind = Object.keys(content).find(
    (key) => !saysNothing.has(key) && content[key] !== undefined && content[key] !== null,
  );

  if (kind === undefined) {
    return Option.none();
  }
  const sent = content[kind];

  if (typeof sent === "string") {
    return Option.some({ sent, said: { text: sent } });
  }
  const written = Option.getOrElse(Schema.decodeUnknownOption(Captioned)(sent), () => ({
    text: null,
    caption: null,
  }));

  if (kind === "extendedTextMessage") {
    return Option.some({ sent, said: { text: written.text ?? "" } });
  }
  const what = described(kind, sent);
  const file = Option.getOrUndefined(fileIn(kind, sent));

  return Option.some({
    sent,
    said: {
      text: written.caption ?? "",
      enclosed: {
        ...(what === undefined ? {} : { described: what }),
        ...Option.match(askedIn(kind, sent), {
          onNone: () => ({}),
          onSome: (asked) => ({ asked }),
        }),
        ...(file === undefined ? {} : { file }),
      },
    },
  });
};

const namingLumkin = ({ number, lid }: Self, text: string) =>
  [number.slice(1), lid?.split("@")[0]].reduce<string>(
    (named, user) => (user ? named.replace(new RegExp(`@${user}\\b`, "g"), handle) : named),
    text,
  );

const tagsIn = (self: Self, sent: unknown): ReadonlyArray<Tag> =>
  Option.match(Schema.decodeUnknownOption(About)(sent), {
    onNone: () => [],
    onSome: ({ contextInfo: { mentionedJid } }) =>
      (mentionedJid ?? []).flatMap((jid) =>
        isSelf(self, jid) ? [] : [{ written: tagOf(jid), account: withoutDevice(jid) }],
      ),
  });

export const milliseconds = (seconds: number | null | undefined) =>
  seconds === null || seconds === undefined ? undefined : seconds * 1000;

export const senderOf = ({
  key,
  pushName,
}: Pick<typeof Payload.Type, "key" | "pushName">): Omit<Sender, "is"> => {
  const { remoteJid, remoteJidAlt, participant, participantAlt } = key;
  const jids = participant ? [participant, participantAlt] : [remoteJid, remoteJidAlt];

  return {
    id: personIn(...jids) ?? remoteJid,
    name: pushName || (phoneIn(...jids) ?? "unknown"),
  };
};

const quotedIn = (
  self: Self,
  payload: typeof Payload.Type,
  about: (typeof About.Type)["contextInfo"],
): Pick<Message, "repliesTo"> => {
  const { stanzaId, participant, quotedMessage } = about;

  if (!stanzaId) {
    return {};
  }
  const { remoteJid, remoteJidAlt, participant: author, participantAlt: authorAlt } = payload.key;
  const theirs = author ? [author, authorAlt] : [remoteJid, remoteJidAlt];
  const said = Option.flatMap(Option.fromNullishOr(quotedMessage), saidIn);
  const from: Sender | undefined = !participant
    ? undefined
    : isSelf(self, participant)
      ? { id: participant, name: "Lumkin", is: "lumkin" }
      : theirs.some((jid) => jid && withoutDevice(jid) === withoutDevice(participant))
        ? { ...senderOf(payload), is: "person" }
        : undefined;

  return {
    repliesTo: {
      message: {
        id: stanzaId,
        payload: null,
        ...(from === undefined ? {} : { from }),
        ...Option.match(said, {
          onNone: () => ({ text: "", enclosed: {} }),
          onSome: ({ said, sent }) => ({
            ...said,
            text: namingLumkin(self, said.text),
            tags: tagsIn(self, sent),
          }),
        }),
        tagsLumkin: false,
      },
    },
  };
};

export const readMessage = (self: Self, saved: unknown): Option.Option<Message> =>
  Option.flatMap(Schema.decodeUnknownOption(Payload)(saved), (payload) =>
    Option.map(saidIn(payload.message), ({ sent, said }) => {
      const sentAt = milliseconds(payload.messageTimestamp);
      const about = Option.map(
        Schema.decodeUnknownOption(About)(sent),
        ({ contextInfo }) => contextInfo,
      );

      return {
        id: payload.key.id,
        payload: saved,
        from: { ...senderOf(payload), is: payload.key.fromMe === true ? "lumkin" : "person" },
        ...(sentAt === undefined ? {} : { sentAt }),
        ...(typeof payload.editedAt === "number" ? { editedAt: payload.editedAt } : {}),
        ...said,
        text: namingLumkin(self, said.text),
        tagsLumkin: Option.exists(about, ({ mentionedJid }) =>
          (mentionedJid ?? []).some((jid) => isSelf(self, jid)),
        ),
        tags: tagsIn(self, sent),
        ...(Option.exists(about, ({ isForwarded }) => isForwarded === true)
          ? { forwardedFrom: "unknown" }
          : {}),
        ...Option.match(about, {
          onNone: () => ({}),
          onSome: (about) => quotedIn(self, payload, about),
        }),
      };
    }),
  );

export const timerIn = (saved: unknown): Option.Option<readonly [string, number]> =>
  Schema.decodeUnknownOption(Payload)(saved).pipe(
    Option.filter(({ key }) => key.fromMe !== true && !isGroup(key.remoteJid)),
    Option.flatMap((payload) =>
      Option.map(saidIn(payload.message), ({ sent }) => [
        senderOf(payload).id,
        Option.match(Schema.decodeUnknownOption(About)(sent), {
          onNone: () => 0,
          onSome: ({ contextInfo }) => contextInfo.expiration ?? 0,
        }),
      ]),
    ),
  );

export const quotable = (saved: unknown): Option.Option<Quoted> =>
  Option.map(Schema.decodeUnknownOption(Payload)(saved), ({ key, message }) => ({ key, message }));
