import { Option, Schema } from "effect";

import type { Arrived, ExternalThread } from "#external/channel.ts";
import { isGroup, isPerson, isSelf, personIn, type Self } from "./addresses.ts";
import type { Answer } from "./answers.ts";
import { Content, contentIn, milliseconds, Payload, readMessage, senderOf } from "./message.ts";
import type { Happened } from "./whatsapp.ts";

const Pressed = Schema.Struct({
  templateButtonReplyMessage: Schema.Struct({ selectedId: Schema.String }),
});

const Reacted = Schema.Struct({
  reactionMessage: Schema.Struct({
    key: Schema.Struct({ id: Schema.String }),
    text: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
});

const Edited = Schema.Struct({
  key: Payload.fields.key,
  update: Schema.Struct({
    message: Schema.Struct({ editedMessage: Schema.Struct({ message: Content }) }),
    messageTimestamp: Schema.Union([Schema.Finite, Schema.FiniteFromString]),
  }),
});

const revoked = 1;

const Deleted = Schema.Struct({
  key: Payload.fields.key,
  update: Schema.Struct({ message: Schema.Null, messageStubType: Schema.Literal(revoked) }),
});

const Shared = Schema.Struct({
  groupHistoryIndividualMessageInfo: Schema.Struct({ bundleMessageKey: Schema.Unknown }),
  key: Payload.fields.key,
});

const greeting = "Lumkin";

const pairing = new RegExp(`^${greeting} ([\\w-]{43})$`);

export const pairingText = (code: string) => `${greeting} ${code}`;

const placeOf = (payload: Pick<typeof Payload.Type, "key">): Option.Option<ExternalThread> => {
  const { fromMe, remoteJid } = payload.key;
  const shared = isGroup(remoteJid);

  return fromMe === true || !(shared || isPerson(remoteJid))
    ? Option.none()
    : Option.some(
        shared
          ? { id: remoteJid, audience: "shared" }
          : { id: senderOf(payload).id, audience: "private" },
      );
};

export const arrivedIn = (self: Self, saved: unknown): Option.Option<Arrived> =>
  Option.gen(function* () {
    const payload = yield* Schema.decodeUnknownOption(Payload)(saved);
    const external = yield* placeOf(payload);
    const sender = senderOf(payload);
    const pressed = Schema.decodeUnknownOption(Pressed)(contentIn(payload.message));

    if (Option.isSome(pressed)) {
      return {
        kind: "press",
        id: external.id,
        by: sender.id,
        button: pressed.value.templateButtonReplyMessage.selectedId,
      };
    }
    const reacted = Schema.decodeUnknownOption(Reacted)(contentIn(payload.message));

    if (Option.isSome(reacted)) {
      const { key, text } = reacted.value.reactionMessage;
      const at = milliseconds(payload.messageTimestamp);

      return {
        kind: "response",
        id: `${external.id}:${payload.key.id}`,
        external,
        by: sender,
        ...(at === undefined ? {} : { at }),
        to: key.id,
        response: { kind: "reaction", ...(text ? { reaction: text } : {}) },
      };
    }
    const message = yield* readMessage(self, saved);
    const code =
      external.audience === "shared" ? undefined : pairing.exec(message.text.trim())?.[1];

    return code === undefined
      ? { kind: "message", id: `${external.id}:${message.id}`, external, message }
      : { kind: "code", externalId: external.id, by: sender, code };
  });

export const answerIn = (
  saved: unknown,
  { to, response }: Pick<Answer, "to" | "response">,
): Option.Option<Arrived> =>
  Option.flatMap(Schema.decodeUnknownOption(Payload)(saved), (payload) => {
    const at = milliseconds(payload.messageTimestamp);

    return Option.map(placeOf(payload), (external) => ({
      kind: "response",
      id: `${external.id}:${payload.key.id}`,
      external,
      by: senderOf(payload),
      ...(at === undefined ? {} : { at }),
      to,
      response,
    }));
  });

export const editedIn = (
  self: Self,
  changed: unknown,
  names: ReadonlyMap<string, string>,
): Option.Option<Arrived> =>
  Option.gen(function* () {
    const { key, update } = yield* Schema.decodeUnknownOption(Edited)(changed);
    const { messageTimestamp } = update;
    const payload = {
      key,
      message: update.message.editedMessage.message,
      messageTimestamp,
      editedAt: messageTimestamp * 1000,
    };
    const external = yield* placeOf(payload);
    const pushName = names.get(senderOf(payload).id);
    const message = yield* readMessage(self, {
      ...payload,
      ...(pushName === undefined ? {} : { pushName }),
    });

    return { kind: "edit", external, message };
  });

export const deletedIn = (changed: unknown): Option.Option<Arrived> =>
  Option.flatMap(Schema.decodeUnknownOption(Deleted)(changed), ({ key }) =>
    Option.map(placeOf({ key }), (external) => ({
      kind: "deleted",
      external,
      by: senderOf({ key }).id,
      byAdmin: false,
      messageId: key.id,
    })),
  );

export const sharedIn = (
  self: Self,
  history: ReadonlyArray<unknown>,
  names: ReadonlyMap<string, string>,
): ReadonlyArray<Arrived> => {
  const shared = history.flatMap((saved) =>
    Option.toArray(
      Option.gen(function* () {
        const { key } = yield* Schema.decodeUnknownOption(Shared)(saved);
        const external = yield* placeOf({ key });
        const payload = yield* Schema.decodeUnknownOption(Payload)(saved);
        const pushName = payload.pushName || names.get(senderOf(payload).id);
        const message = yield* readMessage(self, {
          ...payload,
          ...(pushName === undefined ? {} : { pushName }),
        });

        return { external, message };
      }),
    ),
  );

  return Map.groupBy(shared, ({ external }) => external.id)
    .values()
    .flatMap(([first, ...others]) =>
      first === undefined
        ? []
        : [
            {
              kind: "shared-history" as const,
              external: first.external,
              messages: [first, ...others].map(({ message }) => message),
            },
          ],
    )
    .toArray();
};

export const nameIn = (saved: unknown): Option.Option<readonly [string, string]> =>
  Option.flatMap(Schema.decodeUnknownOption(Payload)(saved), (payload) =>
    payload.pushName
      ? Option.some([senderOf(payload).id, payload.pushName] as const)
      : Option.none(),
  );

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
