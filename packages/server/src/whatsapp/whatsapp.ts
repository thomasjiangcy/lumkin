import { createHash, randomUUID } from "node:crypto";
import type { Agent } from "node:https";
import { join } from "node:path";
import type { Readable } from "node:stream";

import type {
  AnyMessageContent,
  BaileysEventMap,
  Contact,
  GroupMetadata,
  GroupParticipant,
  MediaType,
  proto,
  ReconnectContext,
  UserFacingSocketConfig,
  WASocket,
} from "baileys";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodeStream from "@effect/platform-node/NodeStream";
import {
  Context,
  Data,
  Deferred,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Queue,
  Schema,
  Stream,
  SubscriptionRef,
} from "effect";

import type { Preview } from "#files/preview.ts";
import { Control } from "#control/control.ts";
import { unlinkEveryone } from "#control/linked.ts";
import { dataDirectory } from "#data-directory.ts";
import { isGroup, numberIn, withoutDevice } from "./addresses.ts";
import { type Answer, answersIn } from "./answers.ts";
import { quietLogger } from "./logger.ts";
import { sentIn } from "./sent.ts";

export type Stopped = "unlinked" | "locked" | "banned" | "used-elsewhere" | "outdated";

export interface Account {
  readonly id: string;
  readonly number: string;
  readonly lid?: string;
  readonly stopped?: Stopped;
}

export type Linking = { readonly qr: string } | { readonly linked: Account };

export class LinkingFailed extends Data.TaggedError("LinkingFailed")<{
  readonly why: "expired" | "needs-passkey" | "unavailable";
}> {}

export class WhatsAppUnavailable extends Data.TaggedError("WhatsAppUnavailable") {}

export class WhatsAppRefused extends Data.TaggedError("WhatsAppRefused")<{
  readonly code: number;
}> {}

export type Happened = Partial<BaileysEventMap>;

type Awaiting = readonly [Happened, Promise<ReadonlyArray<Answer>>];

export type Take = (happened: Happened, answers: ReadonlyArray<Answer>) => Effect.Effect<void>;

export interface Server {
  readonly url: string;
  readonly root: Uint8Array;
  readonly files: Agent;
}

export interface Quoted {
  readonly key: proto.IMessageKey;
  readonly message: Readonly<Record<string, unknown>>;
}

export interface Group {
  readonly name: string;
  readonly members: ReadonlyArray<string>;
  readonly admins: ReadonlyArray<string>;
  readonly broadcast: boolean;
}

export interface Outgoing {
  readonly name: string;
  readonly mediaType: string;
  readonly size: number;
  readonly contents: Stream.Stream<Uint8Array, unknown>;
  readonly original: boolean;
  readonly preview: Effect.Effect<Option.Option<Preview>>;
}

const shownAs: Readonly<Record<string, "image" | "video" | "audio">> = {
  "image/jpeg": "image",
  "image/png": "image",
  "video/mp4": "video",
  "audio/mpeg": "audio",
  "audio/mp4": "audio",
  "audio/ogg": "audio",
};

const contentOf = (
  { name, mediaType }: Outgoing,
  kind: "image" | "video" | "audio" | undefined,
  stream: Readable,
  preview: Option.Option<Preview>,
): AnyMessageContent => {
  const media = { stream };
  const looks = Option.match(preview, {
    onNone: () => ({}),
    onSome: ({ jpeg, width, height }) => ({
      jpegThumbnail: Buffer.from(jpeg).toString("base64"),
      width,
      height,
    }),
  });

  switch (kind) {
    case "image":
      return { image: media, mimetype: mediaType, ...looks };
    case "video":
      return { video: media, mimetype: mediaType, ...looks };
    case "audio":
      return { audio: media, mimetype: mediaType };
    case undefined:
      return { document: media, mimetype: mediaType, fileName: name };
  }
};

interface Live {
  readonly socket: WASocket;
  readonly groups: Map<string, GroupMetadata>;
  readonly sent: Effect.Success<ReturnType<typeof sentIn>>;
  readonly opened: SubscriptionRef.SubscriptionRef<boolean>;
  readonly confirming: Map<string, Promise<unknown>>;
}

interface SendOptions {
  readonly key?: string | undefined;
  readonly quoted?: Quoted | undefined;
}

export const provider = "whatsapp";

const temporarilyBanned = 402;
const timedOut = 408;
const connectionClosed = 428;
const opensWithin = Duration.seconds(10);
const uploadsWithin = Duration.minutes(10);
const largestAsMedia = 16_000_000;

const stops: Readonly<Record<number, Stopped>> = {
  401: "unlinked",
  403: "locked",
  405: "outdated",
  406: "banned",
  409: "outdated",
  411: "unlinked",
  440: "used-elsewhere",
};

const Confirmed = Schema.Struct({
  attrs: Schema.Struct({ error: Schema.optionalKey(Schema.FiniteFromString) }),
});

const accountIn = (id: string, me: Contact): Account => ({
  id,
  number: numberIn(me.id),
  ...(me.lid === undefined ? {} : { lid: withoutDevice(me.lid) }),
});

const codeOf = (error: unknown) => {
  const code = Object(Object(error).output).statusCode;

  return typeof code === "number" ? code : undefined;
};

const refusalOf = (error: unknown) => {
  const { data } = Object(error);

  return typeof data === "number" ? data : codeOf(error);
};

const messageIdFor = (to: string, key: string) =>
  `3EB0${createHash("sha256").update(`${to}\n${key}`).digest("hex").slice(0, 18).toUpperCase()}`;

const confirmationOf = (
  { socket, confirming }: Live,
  messageId: string,
  within: Duration.Duration | undefined,
) => {
  const already = confirming.get(messageId);

  if (already !== undefined) {
    return already;
  }
  const confirmation = socket
    .waitForMessage(messageId, within === undefined ? undefined : Duration.toMillis(within))
    .finally(() => confirming.delete(messageId));

  confirming.set(messageId, confirmation);
  return confirmation;
};

const namesOf = ({ id, lid, phoneNumber }: GroupParticipant) =>
  [id, lid, phoneNumber].flatMap((jid) => (jid ? [withoutDevice(jid)] : []));

const groupIn = ({ subject, participants, ...about }: GroupMetadata): Group => ({
  name: subject,
  members: participants.flatMap(namesOf),
  admins: participants.filter(({ admin }) => admin).flatMap(namesOf),
  broadcast: about.isCommunity === true || about.isCommunityAnnounce === true,
});

const changedIn = (happened: Happened) =>
  [
    ...(happened["groups.update"] ?? []),
    ...(happened["group-participants.update"] === undefined
      ? []
      : [happened["group-participants.update"]]),
  ].flatMap(({ id }) => (id === undefined ? [] : [id]));

const ended = (socket: WASocket) =>
  Effect.promise(() => socket.end(undefined).catch(() => undefined));

const connecting = (socket: WASocket) =>
  Effect.promise(() => socket.connect().catch(() => undefined));

const make = Effect.fnUntraced(function* (server?: Server) {
  const folder = join(yield* dataDirectory, provider);
  const control = yield* Control;
  const fs = yield* FileSystem.FileSystem;
  const run = Effect.runForkWith(yield* Effect.context());
  const library = yield* Effect.cached(Effect.promise(() => import("baileys")));
  const logger = quietLogger(run);

  let live: Live | undefined;

  const session = Effect.fnUntraced(function* (id: string) {
    const { useSqliteAuthState } = yield* library;

    yield* fs.makeDirectory(join(folder, id), { recursive: true, mode: 0o700 });

    return yield* Effect.acquireRelease(
      Effect.promise(() =>
        useSqliteAuthState({ dbPath: join(folder, id, "session.db"), driver: "node:sqlite" }),
      ),
      ({ close }) => Effect.sync(close),
    );
  }, Effect.orDie);

  const discard = (id: string) =>
    Effect.orDie(fs.remove(join(folder, id), { recursive: true, force: true }));

  const saved = Effect.gen(function* () {
    const ids = (yield* fs.exists(folder)) ? yield* fs.readDirectory(folder) : [];
    let found = Option.none<Account>();

    for (const id of ids) {
      const me = yield* Effect.scoped(Effect.map(session(id), ({ state }) => state.creds.me));

      if (me === undefined || Option.isSome(found)) {
        yield* discard(id);
      } else {
        found = Option.some(accountIn(id, me));
      }
    }
    return found;
  }).pipe(Effect.orDie);

  const account = yield* SubscriptionRef.make(yield* saved);

  const socketFor = Effect.fnUntraced(function* (
    { state }: Effect.Success<ReturnType<typeof session>>,
    config: Pick<UserFacingSocketConfig, "reconnect" | "getMessage" | "cachedGroupMetadata">,
  ) {
    const {
      default: makeSocket,
      isJidBroadcast,
      isJidNewsletter,
      makeCacheableSignalKeyStore,
    } = yield* library;

    return yield* Effect.acquireRelease(
      Effect.sync(() =>
        makeSocket({
          auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
          autoConnect: false,
          logger,
          browser: ["Lumkin", "Chrome", "1.0.0"],
          markOnlineOnConnect: false,
          syncFullHistory: false,
          shouldSyncHistoryMessage: () => false,
          autoImportGroupHistory: true,
          shouldIgnoreJid: (jid) => isJidBroadcast(jid) === true || isJidNewsletter(jid) === true,
          ...(server === undefined
            ? {}
            : {
                waWebSocketUrl: server.url,
                fetchAgent: server.files,
                noiseCertificateRoot: { publicKey: server.root },
              }),
          ...config,
        }),
      ),
      ended,
    );
  });

  const leave = Effect.fnUntraced(function* ({ id }: Account) {
    const socket = live?.socket;

    if (socket !== undefined) {
      yield* Effect.promise(() => socket.logout().catch(() => socket.end(undefined)));
    }
    yield* discard(id);
  });

  const unpairEveryone = unlinkEveryone(provider).pipe(
    Effect.orDie,
    Effect.provideService(Control, control),
  );

  const replaceWith = Effect.fnUntraced(function* (linked: Account) {
    const before = yield* SubscriptionRef.get(account);

    if (!Option.exists(before, ({ number }) => number === linked.number)) {
      yield* unpairEveryone;
    }
    yield* Effect.forEach(Option.toArray(before), leave, { discard: true });
    yield* SubscriptionRef.set(account, Option.some(linked));
  });

  const link = Stream.callback<Linking, LinkingFailed>(
    Effect.fnUntraced(function* (queue) {
      const id = randomUUID();
      const failed = yield* Deferred.make<LinkingFailed["why"]>();
      const { state, saveCreds } = yield* session(id);
      const finished = yield* Effect.cached(
        Effect.gen(function* () {
          const { me } = state.creds;

          if (me === undefined) {
            yield* discard(id);
            return Option.none<Account>();
          }
          const linked = accountIn(id, me);

          yield* Effect.promise(saveCreds);
          yield* replaceWith(linked);
          return Option.some(linked);
        }),
      );

      yield* Effect.addFinalizer(() => finished);
      const socket = yield* socketFor(
        { state, saveCreds, close: () => undefined },
        { reconnect: false },
      );
      const fail = (why: LinkingFailed["why"]) => Deferred.doneUnsafe(failed, Effect.succeed(why));

      socket.ev.on("connection.update", ({ qr, connection, lastDisconnect }) => {
        if (qr !== undefined) {
          Queue.offerUnsafe(queue, { qr });
        }
        if (connection === "close") {
          fail(codeOf(lastDisconnect?.error) === 408 ? "expired" : "unavailable");
        }
      });
      socket.ws.on("CB:notification,type:passkey_prologue_request", () => fail("needs-passkey"));
      yield* Effect.forkScoped(connecting(socket));

      const why = yield* Deferred.await(failed);

      yield* ended(socket);
      const linked = yield* Effect.uninterruptible(finished);

      if (Option.isNone(linked)) {
        yield* Queue.fail(queue, new LinkingFailed({ why }));
      } else {
        yield* Queue.offer(queue, { linked: linked.value });
        yield* Queue.end(queue);
      }
    }),
  );

  const stop = (id: string, stopped: Stopped) =>
    Effect.logWarning(`WhatsApp stopped this account from working: ${stopped}`).pipe(
      Effect.andThen(
        SubscriptionRef.update(
          account,
          Option.map((current) => (current.id === id ? { ...current, stopped } : current)),
        ),
      ),
    );

  const reconnectFor = Effect.fnUntraced(function* (id: string) {
    const { defaultReconnectPolicy } = yield* library;

    return (context: ReconnectContext) => {
      const { statusCode = 0, initiatedBy } = context;
      const why = stops[statusCode];

      if (initiatedBy !== "local" && why !== undefined) {
        run(stop(id, why));
        return false;
      }
      return statusCode === temporarilyBanned
        ? Duration.toMillis(Duration.hours(1))
        : defaultReconnectPolicy(context);
    };
  });

  const listen = Effect.fn("whatsapp.listen")(function* ({ id }: Account, take: Take) {
    const happened = yield* Queue.unbounded<Awaiting>();
    const takeNext = ([each, answers]: Awaiting) =>
      Effect.flatMap(
        Effect.promise(() => answers),
        (answers) => take(each, answers),
      );

    yield* Effect.addFinalizer(() =>
      Effect.flatMap(Queue.clear(happened), Effect.forEach(takeNext)),
    );
    const saved = yield* session(id);
    const baileys = yield* library;
    const sent = yield* sentIn(join(folder, id), baileys.WAProto);
    const groups = new Map<string, GroupMetadata>();
    const getMessage = ({ id }: proto.IMessageKey) => Effect.runPromise(sent.find(id ?? ""));
    const socket = yield* socketFor(saved, {
      reconnect: yield* reconnectFor(id),
      getMessage,
      cachedGroupMetadata: (id) => Promise.resolve(groups.get(id)),
    });

    const opened = yield* SubscriptionRef.make(false);

    socket.ev.on("creds.update", saved.saveCreds);
    socket.ev.on("connection.update", ({ connection }) => {
      if (connection !== undefined) {
        run(SubscriptionRef.set(opened, connection === "open"));
      }
    });
    socket.ev.process((each) => {
      changedIn(each).forEach((id) => groups.delete(id));
      Queue.offerUnsafe(happened, [
        each,
        answersIn(baileys, socket, getMessage, each["messages.upsert"]?.messages ?? []).catch(
          (cause: unknown) => {
            run(Effect.logWarning("Couldn't read a vote on WhatsApp", cause));
            return [];
          },
        ),
      ]);
    });
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        live = { socket, groups, sent, opened, confirming: new Map() };
      }),
      () =>
        Effect.sync(() => {
          live = undefined;
        }),
    );
    yield* Effect.forkScoped(connecting(socket));

    return yield* Queue.peek(happened).pipe(
      Effect.andThen(Effect.uninterruptible(Effect.flatMap(Queue.take(happened), takeNext))),
      Effect.forever,
    );
  }, Effect.scoped);

  const connected = Effect.suspend(() => {
    const current = live;

    return current === undefined
      ? Effect.fail(new WhatsAppUnavailable())
      : SubscriptionRef.changes(current.opened).pipe(
          Stream.filter((opened) => opened),
          Stream.runHead,
          Effect.timeoutOrElse({
            duration: opensWithin,
            orElse: () => Effect.fail(new WhatsAppUnavailable()),
          }),
          Effect.as(current),
        );
  });

  const asking = <A>(ask: () => Promise<A>) =>
    Effect.tryPromise({
      try: ask,
      catch: (error) => {
        const code = refusalOf(error);

        return code === undefined || code === timedOut || code === connectionClosed
          ? new WhatsAppUnavailable()
          : new WhatsAppRefused({ code });
      },
    });

  const send = Effect.fn("whatsapp.send")(function* (
    to: string,
    content: AnyMessageContent,
    { key, quoted, within }: SendOptions & { readonly within?: Duration.Duration } = {},
  ) {
    const { generateMessageIDV2, proto } = yield* library;
    const current = yield* connected;
    const { socket, sent, groups } = current;
    const timer = isGroup(to) ? (groups.get(to)?.ephemeralDuration ?? 0) : yield* sent.timerFor(to);
    const messageId =
      key === undefined ? generateMessageIDV2(socket.user?.id) : messageIdFor(to, key);
    const [message, confirmed] = yield* asking(() =>
      Promise.all([
        socket.sendMessage(to, content, {
          messageId,
          ...(timer === 0 ? {} : { ephemeralExpiration: timer }),
          ...(quoted === undefined
            ? {}
            : { quoted: { key: quoted.key, message: proto.Message.fromObject(quoted.message) } }),
        }),
        confirmationOf(current, messageId, within),
      ]),
    );
    const { error } = Schema.decodeUnknownSync(Confirmed)(confirmed).attrs;

    if (error !== undefined) {
      return yield* new WhatsAppRefused({ code: error });
    }
    if (message?.message) {
      yield* sent.keep(messageId, message.message);
    }

    return messageId;
  });

  const sendFile = Effect.fn("whatsapp.sendFile")(function* (
    to: string,
    file: Outgoing,
    key?: string,
  ) {
    const { original, size, mediaType } = file;
    const kind = original || size > largestAsMedia ? undefined : shownAs[mediaType];
    const preview = kind === "image" || kind === "video" ? yield* file.preview : Option.none();
    const stream = yield* Effect.acquireRelease(NodeStream.toReadable(file.contents), (stream) =>
      Effect.sync(() => stream.destroy()),
    );

    return yield* send(to, contentOf(file, kind, stream, preview), { key, within: uploadsWithin });
  }, Effect.scoped);

  const download = Effect.fnUntraced(function* (kind: MediaType, path: string, key: string) {
    const { socket } = yield* connected;
    const contents = yield* asking(async () => {
      await socket.refreshMediaConn();
      return socket.downloadContentFromMessage(
        { directPath: path, mediaKey: Buffer.from(key, "base64") },
        kind,
      );
    });

    return NodeStream.fromReadable({ evaluate: () => contents });
  });

  const group = Effect.fn("whatsapp.group")(function* (
    id: string,
    asked: "again" | "once" = "once",
  ) {
    const { socket, groups } = yield* connected;
    const known = asked === "again" ? undefined : groups.get(id);

    if (known !== undefined) {
      return groupIn(known);
    }
    const found = yield* asking(() => socket.groupMetadata(id));

    groups.set(id, found);
    return groupIn(found);
  });

  return WhatsApp.of({
    account: SubscriptionRef.get(account),
    changes: SubscriptionRef.changes(account),
    link,
    listen,
    send,
    sendFile,
    download,
    group,
    keepTimer: (person, seconds) =>
      Effect.suspend(() => live?.sent.keepTimer(person, seconds) ?? Effect.void),
    leaveGroup: (id) =>
      Effect.flatMap(connected, ({ socket }) => asking(() => socket.groupLeave(id))),
    showTyping: (to) =>
      Effect.flatMap(connected, ({ socket }) =>
        asking(() => socket.sendPresenceUpdate("composing", to)),
      ),
    forget: Effect.gen(function* () {
      yield* Effect.forEach(Option.toArray(yield* SubscriptionRef.get(account)), leave);
      yield* unpairEveryone;
      yield* SubscriptionRef.set(account, Option.none());
    }).pipe(Effect.withSpan("whatsapp.forget")),
  });
});

export class WhatsApp extends Context.Service<
  WhatsApp,
  {
    readonly account: Effect.Effect<Option.Option<Account>>;
    readonly changes: Stream.Stream<Option.Option<Account>>;
    readonly link: Stream.Stream<Linking, LinkingFailed>;
    readonly listen: (account: Account, take: Take) => Effect.Effect<never>;
    readonly send: (
      to: string,
      content: AnyMessageContent,
      options?: SendOptions,
    ) => Effect.Effect<string, WhatsAppUnavailable | WhatsAppRefused>;
    readonly sendFile: (
      to: string,
      file: Outgoing,
      key?: string,
    ) => Effect.Effect<string, WhatsAppUnavailable | WhatsAppRefused>;
    readonly download: (
      kind: MediaType,
      path: string,
      key: string,
    ) => Effect.Effect<Stream.Stream<Uint8Array, unknown>, WhatsAppUnavailable | WhatsAppRefused>;
    readonly group: (
      id: string,
      asked?: "again" | "once",
    ) => Effect.Effect<Group, WhatsAppUnavailable | WhatsAppRefused>;
    readonly keepTimer: (person: string, seconds: number) => Effect.Effect<void>;
    readonly leaveGroup: (id: string) => Effect.Effect<void, WhatsAppUnavailable | WhatsAppRefused>;
    readonly showTyping: (to: string) => Effect.Effect<void, WhatsAppUnavailable | WhatsAppRefused>;
    readonly forget: Effect.Effect<void>;
  }
>()("lumkin/WhatsApp") {
  static readonly layerAt = (server?: Server) =>
    Layer.effect(WhatsApp, make(server)).pipe(Layer.provide(NodeFileSystem.layer));

  static readonly layer = WhatsApp.layerAt();
}
