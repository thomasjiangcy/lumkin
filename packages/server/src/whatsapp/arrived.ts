import { Option, Schema } from "effect";

import type { Arrived } from "#external/channel.ts";
import { isGroup, isPerson, isSelf, personIn, type Self } from "./addresses.ts";
import { Content, contentIn, Payload, readMessage, senderOf } from "./message.ts";
import type { Happened } from "./whatsapp.ts";

const Pressed = Schema.Struct({
  templateButtonReplyMessage: Schema.Struct({ selectedId: Schema.String }),
});

const Edited = Schema.Struct({
  protocolMessage: Schema.Struct({
    key: Schema.Struct({ id: Schema.String }),
    editedMessage: Content,
    timestampMs: Schema.optionalKey(Schema.Union([Schema.Finite, Schema.FiniteFromString])),
  }),
});

const greeting = "Lumkin";

const pairing = new RegExp(`^${greeting} ([\\w-]{43})$`);

export const pairingText = (code: string) => `${greeting} ${code}`;

export const arrivedIn = (self: Self, saved: unknown): Option.Option<Arrived> =>
  Option.flatMap(Schema.decodeUnknownOption(Payload)(saved), (payload): Option.Option<Arrived> => {
    const { key } = payload;

    const shared = isGroup(key.remoteJid);

    if (key.fromMe === true || !(shared || isPerson(key.remoteJid))) {
      return Option.none();
    }
    const sender = senderOf(payload);
    const external = shared
      ? { id: key.remoteJid, audience: "shared" as const }
      : { id: sender.id, audience: "private" as const };
    const content = contentIn(payload.message);
    const pressed = Schema.decodeUnknownOption(Pressed)(content);

    if (Option.isSome(pressed)) {
      return Option.some({
        kind: "press",
        id: external.id,
        by: sender.id,
        button: pressed.value.templateButtonReplyMessage.selectedId,
      });
    }
    const edited = Schema.decodeUnknownOption(Edited)(content);

    if (Option.isSome(edited)) {
      const { key: original, editedMessage, timestampMs } = edited.value.protocolMessage;

      return Option.map(
        readMessage(self, {
          ...payload,
          key: { ...key, id: original.id },
          message: editedMessage,
          ...(timestampMs === undefined ? {} : { editedAt: timestampMs }),
        }),
        (message) => ({ kind: "edit", external, message }),
      );
    }
    return Option.map(readMessage(self, saved), (message): Arrived => {
      const code = shared ? undefined : pairing.exec(message.text.trim())?.[1];

      return code === undefined
        ? { kind: "message", id: `${external.id}:${message.id}`, external, message }
        : { kind: "code", externalId: external.id, by: sender, code };
    });
  });

export const addedIn = (self: Self, happened: Happened): ReadonlyArray<Arrived> => {
  const { "groups.upsert": started = [], "group-participants.update": changed } = happened;
  const joined =
    changed?.action === "add" &&
    changed.participants.some(({ id, lid, phoneNumber }) =>
      [id, lid, phoneNumber].some((jid) => jid && isSelf(self, jid)),
    )
      ? [changed]
      : [];

  return [...started, ...joined].map(({ id, author, authorPn }) => ({
    kind: "added",
    external: { id },
    by: personIn(author, authorPn) ?? "",
    broadcast: false,
  }));
};
