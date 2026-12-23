import { Data, Duration, Effect, Option, Redacted, Schema, Semaphore, Stream } from "effect";

import type { SecretStore } from "#secrets/store.ts";
import { type AppKey, Mtproto, type Sent, Unreachable } from "./telegram-mtproto.ts";

const secretName = "telegram/app";

const signingInLasts = Duration.seconds(30);

export const stallsAfter = Duration.minutes(1);

const App = Schema.Struct({
  id: Schema.Int,
  hash: Schema.RedactedFromValue(Schema.String),
  session: Schema.NullOr(
    Schema.Struct({ bot: Schema.String, value: Schema.RedactedFromValue(Schema.String) }),
  ),
});

export type App = typeof App.Type;

const Saved = Schema.fromJsonString(App);

export class NoApp extends Data.TaggedError("NoApp") {}

type Token = Redacted.Redacted<string>;

const botOf = (token: Token) => Redacted.value(token).split(":")[0] ?? "";

const giveUp = () => Effect.fail(new Unreachable());

export const makeApp = Effect.fnUntraced(function* (secrets: typeof SecretStore.Service) {
  const mtproto = yield* Mtproto;
  const oneAtATime = yield* Semaphore.make(1);

  const saved = secrets.get(secretName).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: (value) => Effect.asSome(Schema.decodeEffect(Saved)(Redacted.value(value))),
      }),
    ),
    Effect.catchTag("SchemaError", Effect.die),
  );

  const save = (app: App) =>
    Schema.encodeEffect(Saved)(app).pipe(
      Effect.flatMap((value) => secrets.set(secretName, Redacted.make(value))),
      Effect.catchTag("SchemaError", Effect.die),
    );

  const forget = secrets.remove(secretName);

  const signIn = Effect.fn("telegram.signInApp")(function* ({ id, hash }: AppKey, token: Token) {
    const value = yield* mtproto
      .signIn({ id, hash }, token)
      .pipe(Effect.timeoutOrElse({ duration: signingInLasts, orElse: giveUp }));

    return { id, hash, session: { bot: botOf(token), value } };
  });

  const signInAgain = Effect.fnUntraced(function* (app: App, token: Token) {
    const signedIn = yield* signIn(app, token);

    if (!Option.exists(yield* saved, ({ id }) => id === app.id)) {
      return yield* new NoApp();
    }
    yield* save(signedIn);

    return signedIn.session.value;
  });

  const open = Effect.fn("telegram.openFile")(
    function* (token: Token, sent: Sent) {
      const found = yield* saved;

      if (Option.isNone(found)) {
        return yield* new NoApp();
      }
      const app = found.value;
      const session =
        app.session?.bot === botOf(token) ? app.session.value : yield* signInAgain(app, token);

      return yield* mtproto.open(app, session, sent).pipe(
        Effect.catchTag("SessionEnded", () =>
          Effect.flatMap(signInAgain(app, token), (again) => mtproto.open(app, again, sent)),
        ),
        Effect.catchTag("SessionEnded", giveUp),
      );
    },
    Effect.catchTag("KeyRefused", () =>
      Effect.logWarning("Telegram turned down the app's key, so Lumkin forgot it").pipe(
        Effect.andThen(forget),
        Effect.andThen(Effect.fail(new NoApp())),
      ),
    ),
    Effect.timeoutOrElse({ duration: stallsAfter, orElse: giveUp }),
  );

  const file = (token: Token, sent: Sent) =>
    Semaphore.takeScoped(oneAtATime, 1).pipe(
      Effect.andThen(open(token, sent)),
      Effect.map(
        Stream.timeoutOrElse({
          duration: stallsAfter,
          orElse: () => Stream.fail(new Unreachable()),
        }),
      ),
      Stream.unwrap,
    );

  return { saved, save, forget, signIn, file };
});
