import { randomUUID } from "node:crypto";
import { join } from "node:path";

import type {
  AnyMessageContent,
  BaileysEventMap,
  MiscMessageGenerationOptions,
  ReconnectContext,
  WAMessage,
  WASocket,
} from "baileys";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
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
  Stream,
  SubscriptionRef,
} from "effect";

import { Control } from "#control/control.ts";
import { unlinkEveryone } from "#control/linked.ts";
import { dataDirectory } from "#data-directory.ts";
import { quietLogger } from "./logger.ts";

export type Stopped = "unlinked" | "locked" | "banned" | "used-elsewhere" | "outdated";

export interface Account {
  readonly id: string;
  readonly number: string;
  readonly stopped?: Stopped;
}

export type Linking = { readonly qr: string } | { readonly linked: Account };

export class LinkingFailed extends Data.TaggedError("LinkingFailed")<{
  readonly why: "expired" | "needs-passkey" | "unavailable";
}> {}

export class WhatsAppUnavailable extends Data.TaggedError("WhatsAppUnavailable")<{
  readonly code?: number;
}> {}

export type Happened = Partial<BaileysEventMap>;

export interface Server {
  readonly url: string;
  readonly root: Uint8Array;
}

const provider = "whatsapp";

const temporarilyBanned = 402;

const stops: Readonly<Record<number, Stopped>> = {
  401: "unlinked",
  403: "locked",
  405: "outdated",
  406: "banned",
  409: "outdated",
  411: "unlinked",
  440: "used-elsewhere",
};

const numberOf = (jid: string) => `+${/^\d+/.exec(jid)?.[0] ?? ""}`;

const codeOf = (error: unknown) => {
  const code = Object(Object(error).output).statusCode;

  return typeof code === "number" ? code : undefined;
};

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

  let live: WASocket | undefined;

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
      const me = yield* Effect.scoped(Effect.map(session(id), ({ state }) => state.creds.me?.id));

      if (me === undefined || Option.isSome(found)) {
        yield* discard(id);
      } else {
        found = Option.some({ id, number: numberOf(me) });
      }
    }
    return found;
  }).pipe(Effect.orDie);

  const account = yield* SubscriptionRef.make(yield* saved);

  const socketFor = Effect.fnUntraced(function* (
    { state }: Effect.Success<ReturnType<typeof session>>,
    reconnect: false | ((context: ReconnectContext) => number | false),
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
          reconnect,
          logger,
          browser: ["Lumkin", "Chrome", "1.0.0"],
          markOnlineOnConnect: false,
          syncFullHistory: false,
          shouldSyncHistoryMessage: () => false,
          shouldIgnoreJid: (jid) => isJidBroadcast(jid) === true || isJidNewsletter(jid) === true,
          ...(server === undefined
            ? {}
            : {
                waWebSocketUrl: server.url,
                noiseCertificateRoot: { publicKey: server.root },
              }),
        }),
      ),
      ended,
    );
  });

  const leave = Effect.fnUntraced(function* ({ id }: Account) {
    const socket = live;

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
          const linked: Account = { id, number: numberOf(me.id) };

          yield* Effect.promise(saveCreds);
          yield* replaceWith(linked);
          return Option.some(linked);
        }),
      );

      yield* Effect.addFinalizer(() => finished);
      const socket = yield* socketFor({ state, saveCreds, close: () => undefined }, false);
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

  const listen = Effect.fn("whatsapp.listen")(function* (
    { id }: Account,
    take: (happened: Happened) => Effect.Effect<void>,
  ) {
    const happened = yield* Queue.unbounded<Happened>();

    yield* Effect.addFinalizer(() =>
      Effect.flatMap(
        Queue.clear(happened),
        Effect.forEach((each) => take(each)),
      ),
    );
    const saved = yield* session(id);
    const socket = yield* socketFor(saved, yield* reconnectFor(id));

    socket.ev.on("creds.update", saved.saveCreds);
    socket.ev.process((each) => {
      Queue.offerUnsafe(happened, each);
    });
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        live = socket;
      }),
      () =>
        Effect.sync(() => {
          live = undefined;
        }),
    );
    yield* Effect.forkScoped(connecting(socket));

    return yield* Queue.peek(happened).pipe(
      Effect.andThen(
        Effect.uninterruptible(Effect.flatMap(Queue.take(happened), (each) => take(each))),
      ),
      Effect.forever,
    );
  }, Effect.scoped);

  const through = <A>(ask: (socket: WASocket) => Promise<A>) =>
    Effect.suspend(() => {
      const socket = live;

      return socket === undefined || socket.status !== "open"
        ? Effect.fail(new WhatsAppUnavailable({}))
        : Effect.tryPromise({
            try: () => ask(socket),
            catch: (error) => {
              const code = codeOf(error);

              return new WhatsAppUnavailable(code === undefined ? {} : { code });
            },
          });
    });

  return WhatsApp.of({
    account: SubscriptionRef.get(account),
    changes: SubscriptionRef.changes(account),
    link,
    listen,
    send: Effect.fn("whatsapp.send")(function* (to, content, options) {
      const sent = yield* through((socket) => socket.sendMessage(to, content, options));

      return sent === undefined ? yield* new WhatsAppUnavailable({}) : sent;
    }),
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
    readonly listen: (
      account: Account,
      take: (happened: Happened) => Effect.Effect<void>,
    ) => Effect.Effect<never>;
    readonly send: (
      to: string,
      content: AnyMessageContent,
      options?: MiscMessageGenerationOptions,
    ) => Effect.Effect<WAMessage, WhatsAppUnavailable>;
    readonly forget: Effect.Effect<void>;
  }
>()("lumkin/WhatsApp") {
  static readonly layerAt = (server?: Server) =>
    Layer.effect(WhatsApp, make(server)).pipe(Layer.provide(NodeFileSystem.layer));

  static readonly layer = WhatsApp.layerAt();
}
