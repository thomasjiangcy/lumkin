import { Effect, Layer, Redacted, Stream } from "effect";

import type { Bot } from "#connections/telegram.ts";
import {
  type AppKey,
  BotRefused,
  FileGone,
  KeyRefused,
  Mtproto,
  SessionEnded,
  type Unreachable,
} from "#connections/telegram-mtproto.ts";

export const appKey: AppKey = { id: 1234567, hash: Redacted.make("the-app-hash") };

export const telegramForApps = (
  token: Bot["token"],
  files: Readonly<Record<string, Stream.Stream<Uint8Array, Unreachable>>> = {},
) => {
  const signIns: Array<string> = [];
  const opened: Array<string> = [];
  const state = { keyWorks: true, session: 0, open: 0, mostOpen: 0 };

  const checked = ({ id, hash }: AppKey) =>
    state.keyWorks && id === appKey.id && Redacted.value(hash) === Redacted.value(appKey.hash)
      ? Effect.void
      : Effect.fail(new KeyRefused());

  return {
    signIns,
    opened,
    state,
    endSession: () => {
      state.session += 1;
    },
    layer: Layer.succeed(
      Mtproto,
      Mtproto.of({
        signIn: (key, given) =>
          Effect.gen(function* () {
            yield* checked(key);
            signIns.push(Redacted.value(given));

            return Redacted.value(given) === Redacted.value(token)
              ? Redacted.make(`the-session-${state.session}`)
              : yield* new BotRefused();
          }),
        open: (key, session, { chat, message }) =>
          Effect.gen(function* () {
            yield* checked(key);

            if (Redacted.value(session) !== `the-session-${state.session}`) {
              return yield* new SessionEnded();
            }
            const file = files[`${chat}/${message}`];

            if (file === undefined) {
              return yield* new FileGone();
            }
            opened.push(`${chat}/${message}`);
            yield* Effect.acquireRelease(
              Effect.sync(() => {
                state.open += 1;
                state.mostOpen = Math.max(state.mostOpen, state.open);
              }),
              () =>
                Effect.sync(() => {
                  state.open -= 1;
                }),
            );

            return file;
          }),
      }),
    ),
  };
};
