import { createHash, createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { Agent } from "node:https";
import { connect } from "node:net";
import { buffer } from "node:stream/consumers";

import {
  addTransactionCapability,
  type BinaryNode,
  compressGroupHistory,
  Curve,
  decodeBinaryNode,
  downloadContentFromMessage,
  DEFAULT_CONNECTION_CONFIG,
  encodeBinaryNode,
  encodeGroupHistory,
  encodeWAMessage,
  encryptedStream,
  GROUP_HISTORY_MIMETYPE,
  messageSecretCrypto,
  generateSignalPubKey,
  type AnyMediaMessageContent,
  prepareWAMessageMedia,
  jidNormalizedUser,
  proto,
  unpadRandomMax16,
  useSqliteAuthState,
} from "baileys";
import { Effect, References } from "effect";
import { type WebSocket, WebSocketServer } from "ws";

import { quietLogger } from "#whatsapp/logger.ts";
import { answerHandshake, makeIdentity } from "./whatsapp-handshake.ts";

const server = "s.whatsapp.net";
const logger = quietLogger((effect) =>
  Effect.runFork(Effect.provideService(effect, References.MinimumLogLevel, "None")),
);

const makePhone = async (name: string, number: string, lid: string) => {
  const { state } = await useSqliteAuthState({ dbPath: ":memory:", driver: "node:sqlite" });
  const { creds } = state;
  const ids = { pn: `${number}@${server}`, lid: `${lid}@lid` };

  creds.me = { id: ids.pn, lid: ids.lid, name };
  const keys = addTransactionCapability(state.keys, logger, {
    maxCommitRetries: 1,
    delayBetweenTriesMs: 0,
  });

  return {
    ...ids,
    name,
    creds,
    signal: DEFAULT_CONNECTION_CONFIG.makeSignalRepository({ creds, keys }, logger),
  };
};

export type Phone = Awaited<ReturnType<typeof makePhone>>;

const number = (value: number, length: number) => {
  const bytes = Buffer.alloc(length);

  bytes.writeUIntBE(value, 0, length);
  return bytes;
};

const childrenOf = (node: BinaryNode | undefined) =>
  Array.isArray(node?.content) ? node.content : [];

const childOf = (node: BinaryNode | undefined, tag: string) =>
  childrenOf(node).find((child) => child.tag === tag);

const bytesOf = ({ content }: BinaryNode) =>
  content instanceof Uint8Array ? content : Buffer.alloc(0);

const registrationOf = (id: number): BinaryNode => ({
  tag: "registration",
  attrs: {},
  content: number(id, 4),
});

const keysOf = (jid: string, { creds }: Phone): BinaryNode => ({
  tag: "user",
  attrs: { jid },
  content: [
    registrationOf(creds.registrationId),
    { tag: "type", attrs: {}, content: Buffer.from([5]) },
    { tag: "identity", attrs: {}, content: creds.signedIdentityKey.public },
    {
      tag: "skey",
      attrs: {},
      content: [
        { tag: "id", attrs: {}, content: number(creds.signedPreKey.keyId, 3) },
        { tag: "value", attrs: {}, content: creds.signedPreKey.keyPair.public },
        { tag: "signature", attrs: {}, content: creds.signedPreKey.signature },
      ],
    },
  ],
});

const devicesOf = (jid: string, { lid }: Phone): BinaryNode => ({
  tag: "user",
  attrs: { jid },
  content: [
    {
      tag: "devices",
      attrs: {},
      content: [
        {
          tag: "device-list",
          attrs: {},
          content: [{ tag: "device", attrs: { id: "0" } }],
        },
      ],
    },
    { tag: "lid", attrs: { val: lid } },
  ],
});

interface Group {
  readonly id: string;
  name: string;
  readonly members: Set<Phone>;
  timer?: number;
}

const infoOf = ({ id, name, members, timer }: Group): BinaryNode => ({
  tag: "group",
  attrs: { id, subject: name, addressing_mode: "lid", creation: "1800000000", s_t: "1800000000" },
  content: [
    ...[...members].map(({ lid, pn }, index) => ({
      tag: "participant",
      attrs: { jid: lid, phone_number: pn, ...(index === 0 ? { type: "admin" } : {}) },
    })),
    ...(timer === undefined ? [] : [{ tag: "ephemeral", attrs: { expiration: String(timer) } }]),
  ],
});

interface Client {
  readonly socket: WebSocket;
  readonly send: (node: BinaryNode) => void;
  readonly pairing?: proto.ClientPayload.IDevicePairingRegistrationData;
}

export interface Sent {
  readonly id: string;
  readonly to: string;
  readonly text: string;
  readonly buttons?: ReadonlyArray<unknown>;
  readonly quotes?: string;
  readonly reactsTo?: string;
  readonly disappearsAfter?: number;
  readonly poll?: { readonly options: ReadonlyArray<string>; readonly secret: Uint8Array };
  readonly tags?: ReadonlyArray<string>;
  readonly file?: {
    readonly kind: string;
    readonly mediaType: string;
    readonly name?: string;
    readonly contents: string;
    readonly preview?: string;
    readonly width?: number | null | undefined;
    readonly height?: number | null | undefined;
  };
}

interface Secret {
  readonly id: string;
  readonly by: Phone;
  readonly secret: Uint8Array;
}

export const secretly = (
  useCase: Parameters<typeof messageSecretCrypto.encryptAddon>[5],
  about: Secret,
  by: Phone,
  contents: Uint8Array,
) => {
  const encIv = randomBytes(12);

  return {
    encIv,
    encPayload: messageSecretCrypto.encryptAddon(
      contents,
      about.secret,
      encIv,
      about.id,
      { originalSender: about.by.lid, addonSender: by.lid },
      useCase,
    ),
  };
};

export const secretEdit = (about: Secret, text: string): proto.IMessage => ({
  secretEncryptedMessage: {
    targetMessageKey: { id: about.id, fromMe: true, remoteJid: "9001@lid" },
    secretEncType: 2,
    ...secretly(
      "Message Edit",
      about,
      about.by,
      proto.Message.encode({
        protocolMessage: {
          type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT,
          key: { id: about.id },
          editedMessage: { conversation: text },
          timestampMs: 1_800_000_060_000,
        },
      }).finish(),
    ),
  },
});

const keyOf = ({ id, by }: Secret, remoteJid: string) => ({ id, remoteJid, participant: by.lid });

export const voteFor = (
  about: Secret,
  group: string,
  by: Phone,
  ...options: ReadonlyArray<string>
): proto.IMessage => ({
  pollUpdateMessage: {
    pollCreationMessageKey: keyOf(about, group),
    senderTimestampMs: 1_800_000_000_000,
    vote: secretly(
      "Poll Vote",
      about,
      by,
      proto.Message.PollVoteMessage.encode({
        selectedOptions: options.map((option) => createHash("sha256").update(option).digest()),
      }).finish(),
    ),
  },
});

export const attends = (
  about: Secret,
  group: string,
  by: Phone,
  answer: proto.Message.IEventResponseMessage,
): proto.IMessage => ({
  encEventResponseMessage: {
    eventCreationMessageKey: keyOf(about, group),
    ...secretly(
      "Event Response",
      about,
      by,
      proto.Message.EventResponseMessage.encode(answer).finish(),
    ),
  },
});

const startFiles = async () => {
  const kept = new Map<string, Buffer>();
  const web = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://files");

    if (request.method === "POST") {
      void buffer(request).then((body) => {
        kept.set(pathname, body);
        response.end(JSON.stringify({ url: `https://files${pathname}`, direct_path: pathname }));
      });
      return;
    }
    const found = kept.get(pathname);

    response.statusCode = found === undefined ? 410 : 200;
    response.end(found);
  });

  web.listen(0, "127.0.0.1");
  await once(web, "listening");
  const address = web.address();
  const port = typeof address === "object" ? address?.port : undefined;

  if (port === undefined) {
    throw new Error("The file host has no port");
  }
  const agent = new (class extends Agent {
    override createConnection() {
      return connect(port, "127.0.0.1");
    }
  })();

  return {
    kept,
    agent,
    host: `127.0.0.1:${port}`,
    stop: () => {
      web.closeAllConnections();
      web.close();
    },
  };
};

const start = async () => {
  const identity = makeIdentity();
  const files = await startFiles();
  const sockets = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  const phones = new Map<string, Phone>();
  const groups = new Map<string, Group>();
  const unconfirmed = new Map<string, BinaryNode>();
  const sent: Array<Sent> = [];
  const received: Array<string> = [];
  const typing: Array<string> = [];
  const left: Array<string> = [];
  const leftGroups: Array<string> = [];
  const groupsAsked: Array<string> = [];
  const knownTo = new Map<Phone, Client["pairing"]>();
  let own: { readonly phone: Phone; readonly keys: Client["pairing"] } | undefined;
  let client: Client | undefined;
  let logins = 0;
  let refusal: string | undefined;
  let turnedDown: string | undefined;
  let losesConfirmation = false;

  await once(sockets, "listening");

  const phoneOf = (jid = "") => {
    const bare = jidNormalizedUser(jid);

    return [...phones.values()].find(({ pn, lid }) => pn === bare || lid === bare);
  };

  const refusedWith = (code: string): Array<BinaryNode> => [
    { tag: "error", attrs: { code, text: "refused" } },
  ];

  const answer = (asked: BinaryNode | undefined, to = ""): Array<BinaryNode> => {
    switch (asked?.tag) {
      case "query": {
        const group = groups.get(to);

        groupsAsked.push(to);
        return group === undefined || own === undefined || !group.members.has(own.phone)
          ? refusedWith("403")
          : [infoOf(group)];
      }
      case "media_conn":
        return [
          {
            tag: "media_conn",
            attrs: { auth: "a", ttl: "3600" },
            content: [
              { tag: "host", attrs: { hostname: files.host, maxContentLengthBytes: "100000000" } },
            ],
          },
        ];
      case "leave":
        childrenOf(asked).forEach(({ attrs: { id = "" } }) => {
          leftGroups.push(id);
          if (own !== undefined) {
            groups.get(id)?.members.delete(own.phone);
          }
        });
        return [];
      case "count":
        return [{ tag: "count", attrs: { value: "100" } }];
      case "digest":
        return [{ tag: "digest", attrs: {} }];
      case "key":
        return [
          {
            tag: "list",
            attrs: {},
            content: childrenOf(asked).flatMap(({ attrs }) => {
              const phone = phoneOf(attrs["jid"]);

              return phone === undefined ? [] : [keysOf(attrs["jid"] ?? "", phone)];
            }),
          },
        ];
      case "usync":
        return [
          {
            tag: "usync",
            attrs: asked.attrs,
            content: [
              {
                tag: "list",
                attrs: {},
                content: childrenOf(childOf(asked, "list")).flatMap(({ attrs }) => {
                  const phone = phoneOf(attrs["jid"]);

                  return phone === undefined ? [] : [devicesOf(attrs["jid"] ?? "", phone)];
                }),
              },
            ],
          },
        ];
      default:
        return [];
    }
  };

  const opens = async (phone: Phone, from: string, sealed: BinaryNode) => {
    const type = sealed.attrs["type"] === "pkmsg" ? "pkmsg" : "msg";
    const opened = await phone.signal.decryptMessage({
      jid: from,
      type,
      ciphertext: bytesOf(sealed),
    });

    return proto.Message.decode(unpadRandomMax16(opened));
  };

  const fileIn = async (message: proto.IMessage) => {
    const { imageMessage, videoMessage, audioMessage, documentMessage } = message;
    const found = [
      { kind: "image" as const, file: imageMessage },
      { kind: "video" as const, file: videoMessage },
      { kind: "audio" as const, file: audioMessage },
      { kind: "document" as const, file: documentMessage },
    ].find(({ file }) => file);

    if (!found?.file) {
      return {};
    }
    const seen = imageMessage ?? videoMessage;
    const contents = await buffer(
      await downloadContentFromMessage(found.file, found.kind, {
        host: files.host,
        agent: files.agent,
      }),
    );

    return {
      file: {
        kind: found.kind,
        mediaType: found.file.mimetype ?? "",
        ...(documentMessage?.fileName ? { name: documentMessage.fileName } : {}),
        contents: contents.toString(),
        ...(seen?.jpegThumbnail
          ? {
              preview: Buffer.from(seen.jpegThumbnail).toString(),
              width: seen.width,
              height: seen.height,
            }
          : {}),
      },
    };
  };

  const keep = async (node: BinaryNode, to: string, message: proto.IMessage) => {
    const {
      conversation,
      extendedTextMessage: extended,
      interactiveMessage: asked,
      reactionMessage: reaction,
      messageContextInfo,
    } = message;
    const poll =
      message.pollCreationMessage ?? message.pollCreationMessageV2 ?? message.pollCreationMessageV3;
    const buttons = asked?.nativeFlowMessage?.buttons ?? [];
    const about = extended?.contextInfo ?? asked?.contextInfo;
    const quotes = about?.stanzaId;
    const tags = about?.mentionedJid ?? [];

    sent.push({
      id: node.attrs["id"] ?? "",
      to,
      text:
        conversation || extended?.text || asked?.body?.text || reaction?.text || poll?.name || "",
      ...(poll
        ? {
            poll: {
              options: (poll.options ?? []).map(({ optionName }) => optionName ?? ""),
              secret: messageContextInfo?.messageSecret ?? new Uint8Array(),
            },
          }
        : {}),
      ...(reaction?.key?.id ? { reactsTo: reaction.key.id } : {}),
      ...(about?.expiration ? { disappearsAfter: about.expiration } : {}),
      ...(quotes ? { quotes } : {}),
      ...(tags.length === 0 ? {} : { tags }),
      ...(await fileIn(message)),
      ...(buttons.length === 0
        ? {}
        : { buttons: buttons.map(({ buttonParamsJson }) => JSON.parse(buttonParamsJson ?? "{}")) }),
    });
  };

  const deliverToGroup = async (group: Group, node: BinaryNode) => {
    const from = own?.phone.lid.replace("@", ":1@") ?? "";
    const reader = [...group.members].find((phone) => phone !== own?.phone);
    const sealed = childrenOf(node).find(({ attrs }) => attrs["type"] === "skmsg");

    if (reader === undefined || sealed === undefined) {
      return;
    }
    const copies = childrenOf(childOf(node, "participants"));
    const mine = copies.find(({ attrs }) => phoneOf(attrs["jid"]) === reader);
    const key = childOf(mine, "enc");

    if (key !== undefined) {
      const { senderKeyDistributionMessage: item } = await opens(reader, from, key);

      if (item) {
        await reader.signal.processSenderKeyDistributionMessage({ item, authorJid: from });
      }
    }
    const opened = await reader.signal.decryptGroupMessage({
      group: group.id,
      authorJid: from,
      msg: bytesOf(sealed),
    });

    await keep(node, group.id, proto.Message.decode(unpadRandomMax16(opened)));
  };

  const deliver = async (node: BinaryNode) => {
    const group = groups.get(node.attrs["to"] ?? "");

    if (group !== undefined) {
      return deliverToGroup(group, node);
    }
    const to = phoneOf(node.attrs["to"]);
    const from = own?.phone.lid.replace("@", ":1@") ?? "";
    const copies = childrenOf(childOf(node, "participants"));
    const mine = copies.find(({ attrs }) => phoneOf(attrs["jid"]) === to) ?? node;
    const sealed = childOf(mine, "enc");

    if (to === undefined || sealed === undefined) {
      return;
    }
    await keep(node, to.lid, await opens(to, from, sealed));
  };

  const ownDevice = () => own?.phone.lid.replace("@", ":1@") ?? "";

  const seal = async (phone: Phone, message: proto.IMessage) => {
    const keys = own?.keys;
    const to = ownDevice();

    if (knownTo.get(phone) !== keys) {
      knownTo.set(phone, keys);
      await phone.signal.injectE2ESession({
        jid: to,
        session: {
          registrationId: Buffer.from(keys?.eRegid ?? []).readUInt32BE(0),
          identityKey: generateSignalPubKey(keys?.eIdent ?? Buffer.alloc(0)),
          signedPreKey: {
            keyId: Buffer.from(keys?.eSkeyId ?? []).readUIntBE(0, 3),
            publicKey: generateSignalPubKey(keys?.eSkeyVal ?? Buffer.alloc(0)),
            signature: keys?.eSkeySig ?? Buffer.alloc(0),
          },
        },
      });
    }
    const { type, ciphertext } = await phone.signal.encryptMessage({
      jid: to,
      data: encodeWAMessage(message),
    });

    return { tag: "enc", attrs: { v: "2", type }, content: ciphertext } satisfies BinaryNode;
  };

  const push = (id: string, node: BinaryNode) => {
    unconfirmed.set(id, node);
    client?.send(node);
    return id;
  };

  const newId = () => `3EB0${randomBytes(9).toString("hex").toUpperCase()}`;

  const changes = (group: Group, by: Phone, change: BinaryNode) => {
    const id = newId();

    push(id, {
      tag: "notification",
      attrs: {
        id,
        from: group.id,
        type: "w:gp2",
        participant: by.lid,
        participant_pn: by.pn,
        t: "1800000000",
      },
      content: [change],
    });
  };

  const saysIn = async (group: Group, phone: Phone, said: string | proto.IMessage) => {
    const id = newId();
    const message = typeof said === "string" ? { conversation: said } : said;
    const { ciphertext, senderKeyDistributionMessage: key } =
      await phone.signal.encryptGroupMessage({
        group: group.id,
        meId: phone.lid,
        data: encodeWAMessage(message),
      });
    const shared = await seal(phone, {
      senderKeyDistributionMessage: {
        groupId: group.id,
        axolotlSenderKeyDistributionMessage: key,
      },
    });

    return push(id, {
      tag: "message",
      attrs: {
        id,
        from: group.id,
        participant: phone.lid,
        participant_pn: phone.pn,
        addressing_mode: "lid",
        notify: phone.name,
        type: "text",
        t: "1800000000",
      },
      content: [shared, { tag: "enc", attrs: { v: "2", type: "skmsg" }, content: ciphertext }],
    });
  };

  const membership = (tag: "add" | "remove", group: Group, phone: Phone, by: Phone) => {
    if (tag === "add") {
      group.members.add(phone);
    } else {
      group.members.delete(phone);
    }
    changes(group, by, {
      tag,
      attrs: {},
      content: [{ tag: "participant", attrs: { jid: phone.lid, phone_number: phone.pn } }],
    });
  };

  const heard = async (from: Client, node: BinaryNode) => {
    const { tag, attrs } = node;
    const [asked] = childrenOf(node);

    if (tag === "iq" && asked?.tag === "remove-companion-device") {
      left.push(own?.phone.pn ?? "");
    }
    if (tag === "iq" && attrs["type"] !== "result" && attrs["type"] !== "error") {
      const content = answer(asked, attrs["to"]);

      from.send({
        tag: "iq",
        attrs: {
          id: attrs["id"] ?? "",
          from: attrs["to"] ?? server,
          type: content[0]?.tag === "error" ? "error" : "result",
        },
        content,
      });
    } else if (tag === "iq" && asked?.tag === "pair-device-sign") {
      from.send({ tag: "stream:error", attrs: { code: "515" } });
      from.socket.close();
    } else if (tag === "message") {
      const error = turnedDown;

      if (error === undefined) {
        await deliver(node);
      }
      if (losesConfirmation) {
        losesConfirmation = false;
        from.socket.terminate();
        return;
      }
      from.send({
        tag: "ack",
        attrs: {
          class: "message",
          id: attrs["id"] ?? "",
          from: attrs["to"] ?? "",
          t: "1",
          ...(error === undefined ? {} : { error }),
        },
      });
    } else if (tag === "chatstate") {
      typing.push(attrs["to"] ?? "");
    } else if (tag === "ack") {
      unconfirmed.delete(attrs["id"] ?? "");
    } else if (tag === "receipt") {
      unconfirmed.delete(attrs["id"] ?? "");
      received.push(attrs["id"] ?? "");
    }
  };

  const welcome = (login: proto.ClientPayload, arrived: Client) => {
    client = arrived;
    if (login.devicePairingData) {
      arrived.send({
        tag: "iq",
        attrs: { id: "pair", from: server, type: "set", xmlns: "md" },
        content: [
          {
            tag: "pair-device",
            attrs: {},
            content: ["first", "second"].map((ref) => ({
              tag: "ref",
              attrs: {},
              content: Buffer.from(ref),
            })),
          },
        ],
      });
      return;
    }
    logins++;
    if (refusal !== undefined) {
      arrived.send({ tag: "failure", attrs: { reason: refusal } });
      return;
    }
    arrived.send({
      tag: "success",
      attrs: { t: "1", lid: own?.phone.lid.replace("@", ":1@") ?? "" },
    });
    for (const { attrs, ...node } of unconfirmed.values()) {
      arrived.send({ ...node, attrs: { ...attrs, offline: "0" } });
    }
    arrived.send({
      tag: "ib",
      attrs: {},
      content: [{ tag: "offline", attrs: { count: "0" } }],
    });
  };

  sockets.on("connection", (socket) => {
    const receive = answerHandshake(
      identity,
      (data) => socket.send(data),
      (login, send) => {
        const arrived: Client = {
          socket,
          send: (node) => send(encodeBinaryNode(node)),
          ...(login.devicePairingData ? { pairing: login.devicePairingData } : {}),
        };

        welcome(login, arrived);
        return (data) =>
          void decodeBinaryNode(Buffer.from(data)).then((node) => heard(arrived, node));
      },
    );

    socket.on("message", (data) => {
      if (Buffer.isBuffer(data)) {
        receive(data);
      }
    });
    socket.on("close", () => {
      if (client?.socket === socket) {
        client = undefined;
      }
    });
  });

  const address = sockets.address();

  if (address === null || typeof address === "string") {
    throw new Error("The server has no port");
  }

  return {
    server: {
      url: `ws://127.0.0.1:${address.port}`,
      root: identity.root,
      files: files.agent,
    },
    files: files.kept,
    sent,
    received,
    typing,
    left,
    leftGroups,
    groupsAsked,
    logins: () => logins,
    phone: async (name: string, number: string, lid: string) => {
      const phone = await makePhone(name, number, lid);

      phones.set(phone.lid, phone);
      return phone;
    },
    scans: (phone: Phone, qr: string) => {
      const [, , , secret = ""] = qr.slice(qr.indexOf("#") + 1).split(",");
      const keys = client?.pairing;
      const details = proto.ADVDeviceIdentity.encode({ rawId: 1, timestamp: 1, keyIndex: 1 });
      const device = details.finish();
      const { public: signedBy, private: signs } = phone.creds.signedIdentityKey;
      const account = proto.ADVSignedDeviceIdentity.encode({
        details: device,
        accountSignatureKey: signedBy,
        accountSignature: Curve.sign(
          signs,
          Buffer.concat([Buffer.from([6, 0]), device, keys?.eIdent ?? Buffer.alloc(0)]),
        ),
      }).finish();

      own = { phone, keys };
      client?.send({
        tag: "iq",
        attrs: { id: "paired", from: server, type: "set", xmlns: "md" },
        content: [
          {
            tag: "pair-success",
            attrs: {},
            content: [
              {
                tag: "device-identity",
                attrs: {},
                content: proto.ADVSignedDeviceIdentityHMAC.encode({
                  details: account,
                  hmac: createHmac("sha256", Buffer.from(secret, "base64"))
                    .update(account)
                    .digest(),
                }).finish(),
              },
              {
                tag: "device",
                attrs: {
                  jid: phone.pn.replace("@", ":1@"),
                  lid: phone.lid.replace("@", ":1@"),
                },
              },
              { tag: "platform", attrs: { name: "android" } },
            ],
          },
        ],
      });
    },
    asksForPasskey: () =>
      client?.send({
        tag: "notification",
        attrs: { id: "passkey", from: server, type: "passkey_prologue_request", t: "1" },
      }),
    says: async (phone: Phone, said: string | proto.IMessage) => {
      const id = newId();
      const message = typeof said === "string" ? { conversation: said } : said;

      return push(id, {
        tag: "message",
        attrs: {
          id,
          from: phone.lid,
          sender_pn: phone.pn,
          addressing_mode: "lid",
          notify: phone.name,
          type: "text",
          t: "1800000000",
        },
        content: [await seal(phone, message)],
      });
    },
    encloses: (content: AnyMediaMessageContent) =>
      prepareWAMessageMedia(content, {
        logger,
        upload: async (path) => {
          const directPath = `/theirs/${files.kept.size}`;

          files.kept.set(directPath, await readFile(path));
          return { mediaUrl: `https://files${directPath}`, directPath };
        },
      }),
    group: (name: string, ...members: ReadonlyArray<Phone>): Group => {
      const group = { id: `1203630${groups.size + 1}@g.us`, name, members: new Set(members) };

      groups.set(group.id, group);
      return group;
    },
    starts: (group: Group, by: Phone) => {
      if (own !== undefined) {
        group.members.add(own.phone);
      }
      changes(group, by, { tag: "create", attrs: {}, content: [infoOf(group)] });
    },
    adds: (group: Group, by: Phone, phone = own?.phone) => {
      if (phone !== undefined) {
        membership("add", group, phone, by);
      }
    },
    removes: (group: Group, by: Phone, phone = own?.phone) => {
      if (phone !== undefined) {
        membership("remove", group, phone, by);
      }
    },
    renames: (group: Group, by: Phone, name: string) => {
      group.name = name;
      changes(group, by, { tag: "subject", attrs: { subject: name } });
    },
    sharesHistory: async (
      group: Group,
      phone: Phone,
      said: ReadonlyArray<{ readonly by: Phone; readonly text: string }>,
    ) => {
      const messages = said.map(({ by, text }, index) => ({
        key: { remoteJid: group.id, fromMe: by === phone, id: newId(), participant: by.lid },
        message: { conversation: text },
        messageTimestamp: 1_799_990_000 + index,
        pushName: by.name,
      }));
      const { mediaKey, encFilePath, fileSha256, fileEncSha256 } = await encryptedStream(
        compressGroupHistory(encodeGroupHistory({ messages: messages.toReversed() })),
        "group-history",
        { logger },
      );
      const directPath = `/theirs/${files.kept.size}`;

      files.kept.set(directPath, await readFile(encFilePath));
      await rm(encFilePath);
      return saysIn(group, phone, {
        messageHistoryBundle: {
          mimetype: GROUP_HISTORY_MIMETYPE,
          fileSha256,
          fileEncSha256,
          mediaKey,
          directPath,
          mediaKeyTimestamp: 1_800_000_000,
          messageHistoryMetadata: {
            historyReceivers: [own?.phone.lid ?? ""],
            oldestMessageTimestampInWindow: 1_799_990_000,
            messageCount: messages.length,
          },
        },
      });
    },
    saysIn,
    asksAgain: (phone: Phone, id: string) =>
      client?.send({
        tag: "receipt",
        attrs: { id, from: phone.lid, type: "retry", t: "1800000000" },
        content: [
          { tag: "retry", attrs: { count: "1", id, t: "1800000000", v: "1" } },
          registrationOf(phone.creds.registrationId),
        ],
      }),
    drops: () => client?.socket.terminate(),
    ends: (code: string) => {
      client?.send({ tag: "stream:error", attrs: { code } });
      client?.socket.close();
    },
    losesNextConfirmation: () => {
      losesConfirmation = true;
    },
    turnsDown: (error: string | undefined) => {
      turnedDown = error;
    },
    refuses: (reason: string | undefined) => {
      refusal = reason;
    },
    stop: async () => {
      sockets.clients.forEach((socket) => socket.terminate());
      sockets.close();
      files.stop();
      await once(sockets, "close");
    },
  };
};

export const startWhatsApp = Effect.acquireRelease(Effect.promise(start), ({ stop }) =>
  Effect.promise(stop),
);
