import { Context, Data, Effect, Layer, Redacted, type Scope, Stream } from "effect";

import { FileLocation, MemoryStorage, MtPeerNotFoundError, tl } from "@mtcute/core";
import { BaseTelegramClient } from "@mtcute/core/client.js";
import { downloadAsStream, getMessages, signInBot } from "@mtcute/core/methods.js";
import type { DcOptions } from "@mtcute/core/utils.js";

import { NodeCrypto, quietly, tcp } from "./mtcute-on-node.ts";

export interface AppKey {
  readonly id: number;
  readonly hash: Redacted.Redacted<string>;
}

export interface Sent {
  readonly chat: number;
  readonly message: number;
}

export class KeyRefused extends Data.TaggedError("KeyRefused") {}

export class BotRefused extends Data.TaggedError("BotRefused") {}

export class SessionEnded extends Data.TaggedError("SessionEnded") {}

export class FileGone extends Data.TaggedError("FileGone") {}

export class Unreachable extends Data.TaggedError("Unreachable") {}

const refusedKeys = new Set([
  "API_ID_INVALID",
  "API_ID_PUBLISHED_FLOOD",
  "CONNECTION_API_ID_INVALID",
]);

const failure = (error: unknown) => {
  if (error instanceof MtPeerNotFoundError) {
    return new FileGone();
  }
  if (!tl.RpcError.is(error)) {
    return new Unreachable();
  }
  if (refusedKeys.has(error.text)) {
    return new KeyRefused();
  }
  if (error.text.startsWith("ACCESS_TOKEN_")) {
    return new BotRefused();
  }
  if (error.code === tl.RpcError.UNAUTHORIZED) {
    return new SessionEnded();
  }
  return error.code === tl.RpcError.BAD_REQUEST || error.code === tl.RpcError.FORBIDDEN
    ? new FileGone()
    : new Unreachable();
};

const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: failure });

const waitingToWrite = 4 * 1024 ** 2;

const make = (defaultDcs?: DcOptions) => {
  const client = ({ id, hash }: AppKey) =>
    Effect.acquireRelease(
      Effect.sync(
        () =>
          new BaseTelegramClient({
            apiId: id,
            apiHash: Redacted.value(hash),
            storage: new MemoryStorage(),
            crypto: new NodeCrypto(),
            transport: tcp,
            platform: quietly,
            updates: false,
            disableUpdates: true,
            logLevel: 0,
            ...(defaultDcs === undefined ? {} : { defaultDcs, fallbackDcs: [] }),
          }),
      ),
      (client) => Effect.promise(() => client.destroy().catch(() => undefined)),
    );

  return Mtproto.of({
    signIn: (key, token) =>
      Effect.gen(function* () {
        const telegram = yield* client(key);

        yield* attempt(() => signInBot(telegram, Redacted.value(token)));

        return Redacted.make(yield* attempt(() => telegram.exportSession()));
      }).pipe(
        Effect.catchTag(["SessionEnded", "FileGone"], () => Effect.fail(new Unreachable())),
        Effect.scoped,
      ),
    open: (key, session, { chat, message }) =>
      Effect.gen(function* () {
        const telegram = yield* client(key);

        yield* attempt(() => telegram.importSession(Redacted.value(session)));
        const [found] = yield* attempt(() => getMessages(telegram, chat, message));
        const media = found?.media;

        if (!(media instanceof FileLocation)) {
          return yield* new FileGone();
        }
        return Stream.fromReadableStream({
          evaluate: () => downloadAsStream(telegram, media, { highWaterMark: waitingToWrite }),
          onError: () => new Unreachable(),
        });
      }),
  });
};

export class Mtproto extends Context.Service<
  Mtproto,
  {
    readonly signIn: (
      key: AppKey,
      token: Redacted.Redacted<string>,
    ) => Effect.Effect<Redacted.Redacted<string>, KeyRefused | BotRefused | Unreachable>;
    readonly open: (
      key: AppKey,
      session: Redacted.Redacted<string>,
      sent: Sent,
    ) => Effect.Effect<
      Stream.Stream<Uint8Array, Unreachable>,
      KeyRefused | BotRefused | SessionEnded | FileGone | Unreachable,
      Scope.Scope
    >;
  }
>()("lumkin/connections/Mtproto") {
  static readonly layerAt = (dcs?: DcOptions) => Layer.sync(Mtproto, () => make(dcs));

  static readonly layer = Mtproto.layerAt();
}
