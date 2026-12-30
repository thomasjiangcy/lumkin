import { expect, it } from "@effect/vitest";
import { proto } from "baileys";
import { Option } from "effect";

import { addedIn, arrivedIn, editedIn, nameIn, pairingText } from "./arrived.ts";

const self = { number: "+15550000001", lid: "9001@lid" };

const from = (message: proto.IMessage, key: proto.IMessageKey & Record<string, unknown> = {}) =>
  Option.getOrUndefined(
    arrivedIn(
      self,
      JSON.parse(
        JSON.stringify({
          key: {
            id: "M1",
            remoteJid: "9002@lid",
            remoteJidAlt: "15550000002@s.whatsapp.net",
            ...key,
          },
          message: proto.Message.decode(proto.Message.encode(message).finish()),
          messageTimestamp: 1_800_000_000,
          pushName: "Ana",
        }),
      ),
    ),
  );

const messageIn = (message: proto.IMessage) => {
  const arrived = from(message);

  return arrived?.kind === "message" ? arrived.message : undefined;
};

it("reads a message, and who it's from whichever way WhatsApp names them", () => {
  const read = {
    kind: "message",
    id: "9002@lid:M1",
    external: { id: "9002@lid", audience: "private" },
    message: {
      id: "M1",
      from: { id: "9002@lid", name: "Ana", is: "person" },
      sentAt: 1_800_000_000_000,
      text: "Hello",
      tagsLumkin: false,
    },
  };

  expect(from({ conversation: "Hello" })).toMatchObject(read);
  expect(
    from(
      { ephemeralMessage: { message: { extendedTextMessage: { text: "Hello" } } } },
      { remoteJid: "15550000002@s.whatsapp.net", remoteJidAlt: "9002:3@lid" },
    ),
  ).toMatchObject(read);
});

it("leaves out what isn't a message to Lumkin", () => {
  expect(from({ conversation: "Mine" }, { fromMe: true })).toBeUndefined();
  expect(from({ conversation: "News" }, { remoteJid: "1@newsletter" })).toBeUndefined();
  expect(from({ senderKeyDistributionMessage: { groupId: "1" } })).toBeUndefined();
  expect(from({ secretEncryptedMessage: { secretEncType: 2 } })).toBeUndefined();
});

it("reads a reaction, and taking one back", () => {
  const read = {
    kind: "response",
    id: "9002@lid:M1",
    external: { id: "9002@lid", audience: "private" },
    by: { id: "9002@lid", name: "Ana" },
    at: 1_800_000_000_000,
    to: "M0",
  };

  expect(from({ reactionMessage: { text: "👍", key: { id: "M0" } } })).toEqual({
    ...read,
    response: { kind: "reaction", reaction: "👍" },
  });
  expect(from({ reactionMessage: { text: "", key: { id: "M0" } } })).toEqual({
    ...read,
    response: { kind: "reaction" },
  });
});

it("reads a pairing code only from the text the link writes", () => {
  const code = "a".repeat(43);

  expect(from({ conversation: pairingText(code) })).toEqual({
    kind: "code",
    externalId: "9002@lid",
    by: { id: "9002@lid", name: "Ana" },
    code,
  });
  expect(from({ conversation: `My password is ${code}` })).toMatchObject({ kind: "message" });
});

it("reads a tapped button", () => {
  expect(
    from({ templateButtonReplyMessage: { selectedId: "no:1", selectedDisplayText: "Not now" } }),
  ).toEqual({ kind: "press", id: "9002@lid", by: "9002@lid", button: "no:1" });
});

it("reads an edit as the message it changes, from whoever changed it", () => {
  const key = { id: "M0", remoteJid: "9002:3@lid", remoteJidAlt: "15550000002@s.whatsapp.net" };
  const name = Option.getOrThrow(nameIn({ key, message: {}, pushName: "Ana" }));
  const edit = (message: proto.IMessage, more: object = {}) =>
    Option.getOrUndefined(
      editedIn(
        self,
        {
          key: { ...key, ...more },
          update: { message: { editedMessage: { message } }, messageTimestamp: 1_800_000_060 },
        },
        new Map([name]),
      ),
    );

  expect(edit({ conversation: "Hello again" })).toMatchObject({
    kind: "edit",
    external: { id: "9002@lid", audience: "private" },
    message: {
      id: "M0",
      from: { id: "9002@lid", name: "Ana" },
      text: "Hello again",
      editedAt: 1_800_000_060_000,
    },
  });
  expect(edit({ conversation: "Mine" }, { fromMe: true })).toBeUndefined();
  expect(Option.isNone(editedIn(self, { key, update: { status: 3 } }, new Map()))).toBe(true);
});

it("says what a message replies to", () => {
  const reply = (participant: string) =>
    messageIn({
      extendedTextMessage: {
        text: "Yes",
        contextInfo: {
          stanzaId: "M0",
          participant,
          quotedMessage: { conversation: "Dinner?" },
          mentionedJid: ["9001@lid"],
        },
      },
    });

  expect(reply("9001@lid")).toMatchObject({
    text: "Yes",
    tagsLumkin: true,
    repliesTo: { message: { id: "M0", from: { is: "lumkin" }, text: "Dinner?" } },
  });
  expect(reply("15550000002@s.whatsapp.net")?.repliesTo).toMatchObject({
    message: { from: { name: "Ana", is: "person" } },
  });
  expect(reply("9003@lid")?.repliesTo).not.toHaveProperty("message.from");
});

it("says what it can't show as text", () => {
  const said = (message: proto.IMessage) => {
    const read = messageIn(message);

    return [read?.enclosed?.described, read?.text];
  };

  expect(said({ imageMessage: { caption: "Look" } })).toEqual(["a photo", "Look"]);
  expect(said({ audioMessage: { ptt: true } })).toEqual(["a voice message", ""]);
  expect(said({ audioMessage: {} })).toEqual(["an audio file", ""]);
  expect(
    said({
      documentWithCaptionMessage: { message: { documentMessage: { caption: "The menu" } } },
    }),
  ).toEqual(["a file", "The menu"]);
  expect(said({ locationMessage: { degreesLatitude: 1.5, degreesLongitude: 2.5 } })).toEqual([
    "a location: 1.5, 2.5",
    "",
  ]);
  expect(
    said({
      locationMessage: {
        degreesLatitude: 1.5,
        degreesLongitude: 2.5,
        name: "Cafe",
        address: "1 Road",
      },
    }),
  ).toEqual(["a place: Cafe, 1 Road (1.5, 2.5)", ""]);
  expect(
    said({
      contactMessage: {
        displayName: "Cy",
        vcard: "BEGIN:VCARD\nFN:Cy\nitem1.TEL;waid=15550000004:+1 555 000 0004\nEND:VCARD",
      },
    }),
  ).toEqual(["a contact: Cy, +1 555 000 0004", ""]);
  expect(
    said({ pollCreationMessageV3: { name: "When?", options: [{ optionName: "Fri" }] } }),
  ).toEqual(['a poll: "When?" with the options "Fri"', ""]);
  expect(messageIn({ orderMessage: { orderId: "1" } })?.enclosed).toEqual({});
  expect(
    messageIn({ extendedTextMessage: { text: "Hi", contextInfo: { isForwarded: true } } }),
  ).toMatchObject({ text: "Hi", forwardedFrom: "unknown" });
});

const inGroup = {
  remoteJid: "120363@g.us",
  remoteJidAlt: undefined,
  participant: "9002:4@lid",
  participantAlt: "15550000002@s.whatsapp.net",
};

it("reads what people say in a group, and never a pairing code there", () => {
  expect(from({ conversation: "Hello all" }, inGroup)).toMatchObject({
    kind: "message",
    id: "120363@g.us:M1",
    external: { id: "120363@g.us", audience: "shared" },
    message: { from: { id: "9002@lid", name: "Ana" }, text: "Hello all", tagsLumkin: false },
  });
  expect(from({ conversation: pairingText("a".repeat(43)) }, inGroup)?.kind).toBe("message");
  expect(from({ templateButtonReplyMessage: { selectedId: "no:1" } }, inGroup)).toEqual({
    kind: "press",
    id: "120363@g.us",
    by: "9002@lid",
    button: "no:1",
  });
});

it("names Lumkin where someone tags it, by either of its addresses", () => {
  const tagged = (text: string, jid: string) =>
    messageIn({ extendedTextMessage: { text, contextInfo: { mentionedJid: [jid] } } });

  expect(tagged("@9001 stop", "9001@lid")).toMatchObject({
    text: "@Lumkin stop",
    tagsLumkin: true,
  });
  expect(tagged("Hi @15550000001!", "15550000001@s.whatsapp.net")).toMatchObject({
    text: "Hi @Lumkin!",
    tagsLumkin: true,
  });
  expect(tagged("Ask @90017", "90017@lid")).toMatchObject({
    text: "Ask @90017",
    tagsLumkin: false,
  });
});

it("sees when Lumkin is added to a group, and not when someone else is", () => {
  const added = (lid: string, action: "add" | "remove" = "add") =>
    addedIn(self, {
      "group-participants.update": {
        id: "120363@g.us",
        author: "9002@lid",
        participants: [{ id: lid }],
        action,
      },
    });

  expect(added("9001@lid")).toEqual([
    { kind: "added", external: { id: "120363@g.us" }, by: "9002@lid", broadcast: false },
  ]);
  expect(added("9003@lid")).toEqual([]);
  expect(added("9001@lid", "remove")).toEqual([]);
});
