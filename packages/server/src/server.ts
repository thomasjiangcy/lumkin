import { Duration, Effect, Layer, Option, Redacted, Schema, Stream } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse, UrlParams } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import { Socket } from "effect/socket";
import { SqlClient } from "effect/sql";

import { type Ask, LumkinApi, providerWords, TooLarge } from "@lumkin/api";
import { SessionCookie } from "@lumkin/api/login.ts";
import { AnthropicApi } from "#connections/anthropic-api.ts";
import { ChatGpt } from "#connections/chatgpt.ts";
import { connectedResult as googleConnected, Google } from "#connections/google.ts";
import { ClaudeCode } from "#claude-code/program.ts";
import { ClaudePlan } from "#connections/claude-plan.ts";
import { OpenAiApi } from "#connections/openai-api.ts";
import { Parallel } from "#connections/parallel.ts";
import { Telegram } from "#connections/telegram.ts";
import { newPairingLink } from "#telegram/pairing.ts";
import { telegramConnected } from "#telegram/polling.ts";
import { Models, signInRefused } from "#model/models.ts";
import { connectedResult as modelConnected, type Provider } from "#model/providers.ts";
import { changeSetting } from "#settings.ts";
import { Search } from "#search/search.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { Stops } from "#thread/stops.ts";
import { decline, searchConnected, switchModel, useFreeSearch } from "#thread/answers.ts";
import { answerAsks, askGroup, connectedAsks } from "#thread/asks.ts";
import { threadChanged } from "#thread/events.ts";
import { ownerId } from "#people.ts";
import { mainThread, markRead, readThread, sendMessage, startThreadOn } from "#thread/threads.ts";
import { fillInFiles, findFile, UploadTooLarge, upload } from "#files/uploads.ts";
import { FileStore } from "#files/store.ts";
import { Challenges } from "#login/challenges.ts";
import { SameOrigin, SignedInWithSession } from "#login/middleware.ts";
import { publicUrl } from "#login/public-url.ts";
import { endSession, isSession, sessionCookieOptions } from "#login/sessions.ts";
import { register, registrationOptions } from "#login/setup.ts";
import { authenticationOptions, signIn } from "#login/sign-in.ts";
import { readSettings } from "./settings.ts";
import { Pages } from "./pages.ts";
import { Updates } from "./updates.ts";

const SystemHandlers = HttpApiBuilder.group(
  LumkinApi,
  "system",
  Effect.fn(function* (handlers) {
    const sql = yield* SqlClient.SqlClient;

    const health = Effect.fn("system.health")(function* () {
      yield* sql`select count(*) from sqlite_schema`.pipe(
        Effect.tapCause((cause) => Effect.logError("Database check failed", cause)),
        Effect.mapError(() => new HttpApiError.ServiceUnavailable()),
      );

      return { status: "ok" } as const;
    });

    return handlers.handle("health", health);
  }),
);

const SetupHandlers = HttpApiBuilder.group(
  LumkinApi,
  "setup",
  Effect.fn(function* (handlers) {
    const url = yield* publicUrl;

    return handlers
      .handle("options", ({ payload }) =>
        registrationOptions(url, payload.token).pipe(
          Effect.catchTag("LinkNotUsable", () => Effect.fail(new HttpApiError.Forbidden())),
          Effect.orDie,
        ),
      )
      .handle("register", ({ payload }) =>
        register(url, payload.token, payload.response).pipe(
          Effect.flatMap((session) =>
            HttpApiBuilder.securitySetCookie(SessionCookie, session, sessionCookieOptions),
          ),
          Effect.catchTags({
            LinkNotUsable: () => Effect.fail(new HttpApiError.Forbidden()),
            PasskeyNotVerified: () => Effect.fail(new HttpApiError.BadRequest()),
          }),
          Effect.orDie,
        ),
      );
  }),
);

const SignInHandlers = HttpApiBuilder.group(
  LumkinApi,
  "signIn",
  Effect.fn(function* (handlers) {
    const url = yield* publicUrl;
    const { endFor } = yield* Updates;

    return handlers
      .handle("options", () => authenticationOptions(url))
      .handle("signIn", ({ payload }) =>
        signIn(url, payload.response).pipe(
          Effect.flatMap((session) =>
            HttpApiBuilder.securitySetCookie(SessionCookie, session, sessionCookieOptions),
          ),
          Effect.catchTag("PasskeyNotVerified", () => Effect.fail(new HttpApiError.BadRequest())),
          Effect.orDie,
        ),
      )
      .handle("signOut", () =>
        HttpApiBuilder.securityDecode(SessionCookie).pipe(
          Effect.map(Redacted.value),
          Effect.tap(endSession),
          Effect.flatMap(endFor),
          Effect.andThen(
            HttpApiBuilder.securitySetCookie(SessionCookie, "", {
              ...sessionCookieOptions,
              maxAge: 0,
            }),
          ),
          Effect.orDie,
        ),
      );
  }),
);

const threadId = (id: number | "main") => (id === "main" ? mainThread() : Effect.succeed(id));

const withGoogleFacts = Effect.fn(function* (asks: ReadonlyArray<typeof Ask.Type>) {
  if (!asks.some(({ capability }) => capability === "google")) {
    return asks;
  }
  const google = yield* Google;
  const clientSaved = yield* google.clientSaved;
  const adding = (yield* google.accounts).length > 0;

  return asks.map((ask) => (ask.capability === "google" ? { ...ask, clientSaved, adding } : ask));
});

const withTelegramBot = Effect.fn(function* (asks: ReadonlyArray<typeof Ask.Type>) {
  if (!asks.some(({ capability }) => capability === "telegram")) {
    return asks;
  }
  const bot = yield* Effect.flatMap(Telegram, ({ bot }) => bot);

  return Option.match(bot, {
    onNone: () => asks,
    onSome: ({ username, started }) =>
      asks.map((ask) =>
        ask.capability === "telegram" ? { ...ask, bot: username, paired: started } : ask,
      ),
  });
});

const withSearchFacts = Effect.fn(function* (asks: ReadonlyArray<typeof Ask.Type>) {
  if (!asks.some(({ capability }) => capability === "search")) {
    return asks;
  }
  const free = yield* Effect.flatMap(Parallel, ({ free }) => free);
  const ranOut = Option.isSome(free) && free.value.ranOut;

  return asks.map((ask) => (ask.capability === "search" ? { ...ask, ranOut } : ask));
});

const ThreadHandlers = HttpApiBuilder.group(LumkinApi, "threads", (handlers) =>
  handlers
    .handle("start", ({ payload }) =>
      startThreadOn(payload.parentEventId).pipe(
        Effect.map((id) => ({ id })),
        Effect.catchTag("NotAMessage", () => Effect.fail(new HttpApiError.UnprocessableEntity())),
        Effect.orDie,
      ),
    )
    .handle("send", ({ params, headers, payload }) =>
      Effect.all([threadId(params.id), ownerId(), fillInFiles(payload.content)]).pipe(
        Effect.flatMap(([id, author, content]) =>
          sendMessage(id, author, content, headers["idempotency-key"]),
        ),
        Effect.catchTags({
          ThreadNotFound: () => Effect.fail(new HttpApiError.NotFound()),
          KeyUsedElsewhere: () => Effect.fail(new HttpApiError.UnprocessableEntity()),
          FileNotFound: () => Effect.fail(new HttpApiError.UnprocessableEntity()),
        }),
        Effect.orDie,
      ),
    )
    .handle("read", ({ params, query }) =>
      Effect.flatMap(
        Effect.flatMap(threadId(params.id), (id) => readThread(id, query.after)),
        ({ parentEventId, readUpTo, events, waiting, asks, threads }) =>
          Effect.map(
            Effect.flatMap(Effect.flatMap(withGoogleFacts(asks), withTelegramBot), withSearchFacts),
            (asks) => ({
              parentEventId,
              readUpTo,
              events,
              asks,
              threads,
              waiting: waiting.map(({ id, data, createdAt }) => ({
                id,
                content: data.content,
                createdAt,
              })),
            }),
          ),
      ).pipe(
        Effect.catchTag("ThreadNotFound", () => Effect.fail(new HttpApiError.NotFound())),
        Effect.orDie,
      ),
    )
    .handle("markRead", ({ params, payload }) =>
      Effect.flatMap(threadId(params.id), (id) => markRead(id, payload.upTo)).pipe(
        Effect.catchTag("ThreadNotFound", () => Effect.fail(new HttpApiError.NotFound())),
        Effect.orDie,
      ),
    )
    .handle("stop", ({ params }) =>
      Effect.gen(function* () {
        const id = yield* threadId(params.id);
        const { stop } = yield* Stops;
        const { wake } = yield* Wakeup;

        if (yield* answerAsks(id, "stopped")) {
          yield* wake;
        }
        yield* stop(id);
      }).pipe(Effect.orDie),
    )
    .handle("switchModel", ({ params }) =>
      Effect.flatMap(Effect.orDie(threadId(params.id)), (id) =>
        Effect.orDie(switchModel(id, params.toolCallId)),
      ).pipe(Effect.flatMap((switched) => (switched ? Effect.void : new HttpApiError.NotFound()))),
    )
    .handle("ask", ({ params }) =>
      Effect.gen(function* () {
        const group = yield* Effect.orDie(askGroup(params.id));

        if (Option.isNone(group)) {
          return yield* new HttpApiError.NotFound();
        }
        const { thread, first, rest } = group.value;
        const [ask = first, ...others] = yield* Effect.orDie(
          Effect.flatMap(
            Effect.flatMap(withGoogleFacts([first, ...rest]), withTelegramBot),
            withSearchFacts,
          ),
        );

        return { thread, asks: [ask, ...others] as const };
      }),
    )
    .handle("decline", ({ params }) =>
      Effect.flatMap(Effect.orDie(threadId(params.id)), (id) =>
        Effect.orDie(decline(id, [params.toolCallId])),
      ).pipe(Effect.flatMap((declined) => (declined ? Effect.void : new HttpApiError.NotFound()))),
    ),
);

const UpdateHandlers = HttpApiBuilder.group(LumkinApi, "updates", (handlers) =>
  handlers.handle("listen", () =>
    Effect.map(
      Effect.flatMap(
        Effect.zip(Updates, HttpApiBuilder.securityDecode(SessionCookie)),
        ([{ listen }, session]) => listen(Redacted.value(session)),
      ),
      (sent) => Stream.concat(Stream.make({ type: "listening" as const }), sent),
    ),
  ),
);

const shownInPlace = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

const FileHandlers = HttpApiBuilder.group(LumkinApi, "files", (handlers) =>
  handlers
    .handleRaw("upload", ({ request, headers }) =>
      upload(request.stream, headers["content-type"]).pipe(
        Effect.catch((error) =>
          error instanceof UploadTooLarge
            ? Effect.fail(new TooLarge({ maxBytes: error.maxBytes }))
            : Effect.die(error),
        ),
      ),
    )
    .handleRaw("download", ({ params, query }) =>
      Effect.gen(function* () {
        const found = yield* Effect.orDie(findFile(params.hash));

        if (Option.isNone(found)) {
          return yield* new HttpApiError.NotFound();
        }

        const { mediaType } = found.value;
        const store = yield* FileStore;
        const disposition = shownInPlace.has(mediaType) ? "inline" : "attachment";

        return HttpServerResponse.stream(Stream.orDie(store.get(params.hash)), {
          contentType: mediaType,
          headers: {
            "content-disposition":
              query.name === undefined
                ? disposition
                : `${disposition}; filename*=UTF-8''${encodeURIComponent(query.name)}`,
            "content-security-policy": "sandbox; default-src 'none'",
            "x-content-type-options": "nosniff",
            "cache-control": "private, max-age=31536000, immutable",
          },
        });
      }),
    ),
);

const signInLasts = Duration.minutes(10);
const textDecoder = new TextDecoder();
const decodeFromPage = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ input: Schema.String }),
      Schema.Struct({ columns: Schema.Int, rows: Schema.Int }),
    ]),
  ),
);

const SettingsHandlers = HttpApiBuilder.group(LumkinApi, "settings", (handlers) =>
  handlers.handle("read", () => Effect.orDie(readSettings())),
);

const ConnectionHandlers = HttpApiBuilder.group(
  LumkinApi,
  "connections",
  Effect.fn(function* (handlers) {
    const chatGpt = yield* ChatGpt;
    const openAiApi = yield* OpenAiApi;
    const anthropicApi = yield* AnthropicApi;
    const claudePlan = yield* ClaudePlan;
    const claudeCode = yield* ClaudeCode;
    const parallel = yield* Parallel;
    const telegram = yield* Telegram;
    const google = yield* Google;
    const search = yield* Search;
    const { origin } = yield* publicUrl;

    const signInOver = (socket: Socket.Socket, size: { columns: number; rows: number }) =>
      Effect.gen(function* () {
        const reader = yield* socket.reader;
        const { write } = yield* socket.writer;
        const started = yield* Effect.exit(claudeCode.signIn(size));
        if (started._tag === "Failure") {
          yield* Effect.logWarning("Couldn't start signing in to Claude Code", started.cause);
          return yield* write(new Socket.CloseEvent(4000));
        }
        const terminal = started.value;
        const fromPage = reader.pull.pipe(
          Effect.flatMap((chunks) =>
            Effect.forEach(chunks, (chunk) => {
              const message = decodeFromPage(
                typeof chunk === "string" ? chunk : textDecoder.decode(chunk),
              );
              return Option.match(message, {
                onNone: () => Effect.void,
                onSome: (message) =>
                  "input" in message
                    ? terminal.write(message.input)
                    : terminal.resize(message.columns, message.rows),
              });
            }),
          ),
          Effect.forever,
        );
        const toPage = Stream.runForEach(terminal.output, write);

        yield* Effect.raceFirst(toPage, fromPage).pipe(
          Effect.timeoutOption(signInLasts),
          Effect.ignore,
        );
        yield* write(new Socket.CloseEvent(1000));
      }).pipe(Effect.ignore, Effect.withSpan("claudeCode.signInSocket"));
    const models = yield* Models;
    const { wake } = yield* Wakeup;
    const { send } = yield* Updates;
    const changed = Effect.all([send({ type: "connections-changed" }), wake], { discard: true });
    const context = yield* Effect.context<SqlClient.SqlClient | Updates>();
    const use = (provider: Provider) =>
      Effect.gen(function* () {
        yield* changeSetting("model.provider", provider);
        const waited = yield* connectedAsks(
          "model",
          providerWords[provider],
          modelConnected(provider),
        );
        yield* Effect.forEach(waited, threadChanged, { discard: true });
      }).pipe(
        Effect.provideService(ChatGpt, chatGpt),
        Effect.provideService(OpenAiApi, openAiApi),
        Effect.provideService(AnthropicApi, anthropicApi),
        Effect.provideService(ClaudePlan, claudePlan),
        Effect.provide(context),
      );

    return handlers
      .handle("list", () =>
        Effect.all({
          model: Effect.gen(function* () {
            const current = yield* models.current;
            const refused = yield* Effect.orDie(signInRefused());

            return {
              connected: Option.isSome(current),
              refused: refused && Option.isSome(current) ? current.value.provider : null,
            };
          }),
          search: Effect.map(search.connected, (connected) => ({ connected })),
          telegram: Effect.map(
            Effect.orDie(telegram.bot),
            Option.match({
              onNone: () => ({ bot: null, started: false, refused: false }),
              onSome: ({ username, started, refused }) => ({ bot: username, started, refused }),
            }),
          ),
        }),
      )
      .handle("signInToChatGpt", () => Effect.orDie(chatGpt.signIn))
      .handle("finishChatGpt", ({ payload }) =>
        chatGpt.finish(payload.address).pipe(
          Effect.andThen(use("chatgpt_plan")),
          Effect.andThen(changed),
          Effect.catchTag("SignInFailed", ({ reason }) =>
            Effect.andThen(
              Effect.logWarning(`Signing in to ChatGPT didn't work: ${reason}`),
              Effect.fail(new HttpApiError.BadRequest()),
            ),
          ),
          Effect.orDie,
        ),
      )
      .handle("retryClaudeDownload", () =>
        claudeCode.retryDownload.pipe(
          Effect.catchTag("ClaudeCodeUnavailable", ({ message }) =>
            Effect.andThen(
              Effect.logWarning(`Couldn't check Claude Code: ${message}`),
              Effect.fail(new HttpApiError.ServiceUnavailable()),
            ),
          ),
        ),
      )
      .handle("claudeStatus", () =>
        claudeCode.status.pipe(
          Effect.catchTag("ClaudeCodeUnavailable", ({ message }) =>
            Effect.andThen(
              Effect.logWarning(`Couldn't check Claude Code: ${message}`),
              Effect.fail(new HttpApiError.ServiceUnavailable()),
            ),
          ),
        ),
      )
      .handleRaw("claudeSignIn", ({ query }) =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          if (request.headers["origin"] !== origin) {
            return HttpServerResponse.empty({ status: 403 });
          }
          const socket = yield* request.upgrade;

          yield* signInOver(socket, query).pipe(Effect.scoped);

          return HttpServerResponse.empty();
        }).pipe(Effect.orDie),
      )
      .handle("connectOpenAi", ({ payload }) =>
        openAiApi
          .connect(payload)
          .pipe(Effect.andThen(use("openai_api")), Effect.andThen(changed), Effect.orDie),
      )
      .handle("connectClaude", ({ payload }) =>
        claudePlan
          .connect(payload)
          .pipe(Effect.andThen(use("claude_plan")), Effect.andThen(changed), Effect.orDie),
      )
      .handle("connectAnthropic", ({ payload }) =>
        anthropicApi
          .connect(payload)
          .pipe(Effect.andThen(use("anthropic_api")), Effect.andThen(changed), Effect.orDie),
      )
      .handle("connectParallel", ({ payload }) =>
        Effect.gen(function* () {
          yield* search.checkParallel(payload.key).pipe(
            Effect.catchTags({
              NoKey: () => Effect.fail(new HttpApiError.BadRequest()),
              SearchFailed: ({ message }) =>
                Effect.andThen(
                  Effect.logWarning(`Couldn't check the Parallel key: ${message}`),
                  Effect.fail(new HttpApiError.ServiceUnavailable()),
                ),
            }),
          );
          yield* Effect.orDie(parallel.connect(payload.key));

          yield* Effect.orDie(searchConnected());
        }),
      )
      .handle("useFreeSearch", () => Effect.orDie(useFreeSearch()))
      .handle("connectTelegram", ({ payload }) =>
        Effect.gen(function* () {
          const username = yield* telegram.botUsername(payload.token).pipe(
            Effect.catchTags({
              TokenRefused: () => Effect.fail(new HttpApiError.BadRequest()),
              TelegramUnavailable: () =>
                Effect.andThen(
                  Effect.logWarning("Couldn't ask Telegram about the bot's token"),
                  Effect.fail(new HttpApiError.ServiceUnavailable()),
                ),
            }),
          );
          const paired = yield* Effect.orDie(telegram.connect({ token: payload.token, username }));

          if (paired) {
            yield* Effect.orDie(telegramConnected(username));
          } else {
            yield* send({ type: "connections-changed" });
          }

          return { paired };
        }),
      )
      .handle("pairTelegram", () =>
        Effect.flatMap(Effect.orDie(telegram.bot), (bot) =>
          Option.isNone(bot)
            ? Effect.fail(new HttpApiError.NotFound())
            : Effect.orDie(newPairingLink(bot.value.username)),
        ),
      )
      .handle("saveGoogleClient", ({ payload }) =>
        payload.clientId.endsWith(".apps.googleusercontent.com")
          ? google
              .saveClient(payload)
              .pipe(Effect.andThen(send({ type: "connections-changed" })), Effect.orDie)
          : Effect.fail(new HttpApiError.BadRequest()),
      );
  }),
);

const signedIn = Effect.gen(function* () {
  const token = (yield* HttpServerRequest.HttpServerRequest).cookies[SessionCookie.key];

  return token !== undefined && (yield* isSession(token).pipe(Effect.orDie));
});

const googleReturnAddress = Effect.map(
  publicUrl,
  ({ origin }) => `${origin}/connections/google/finish`,
);

const startGoogleSignIn = Effect.gen(function* () {
  if (!(yield* signedIn)) {
    return HttpServerResponse.redirect("/sign-in");
  }

  const google = yield* Google;

  return yield* google.signIn(yield* googleReturnAddress).pipe(
    Effect.map(({ url }) => HttpServerResponse.redirect(url)),
    Effect.catchTag("GoogleSignInFailed", ({ reason }) =>
      Effect.succeed(
        HttpServerResponse.text(`Lumkin can't sign in to Google yet: ${reason}.`, {
          status: 400,
        }),
      ),
    ),
    Effect.orDie,
  );
});

const finishGoogleSignIn = Effect.gen(function* () {
  if (!(yield* signedIn)) {
    return HttpServerResponse.redirect("/sign-in");
  }

  const request = yield* HttpServerRequest.HttpServerRequest;
  const google = yield* Google;
  const { send } = yield* Updates;
  const { wake } = yield* Wakeup;

  return yield* google.finish(new URL(request.url, "http://lumkin").searchParams).pipe(
    Effect.flatMap((account) =>
      Effect.gen(function* () {
        const waited = yield* connectedAsks("google", account, googleConnected(account));

        yield* send({ type: "connections-changed" });
        if (waited.length > 0) {
          yield* wake;
          yield* Effect.forEach(waited, threadChanged, { discard: true });
        }

        return HttpServerResponse.text(
          `Connected ${account}. You can close this tab and go back to Lumkin.`,
        );
      }),
    ),
    Effect.catchTag("GoogleSignInFailed", ({ reason }) =>
      Effect.as(
        Effect.logWarning(`Google sign-in didn't finish: ${reason}`),
        HttpServerResponse.text(
          `Google didn't finish signing in: ${reason}. Go back to Lumkin and sign in again.`,
          { status: 400 },
        ),
      ),
    ),
    Effect.orDie,
  );
});

const startParallelSignIn = Effect.gen(function* () {
  if (!(yield* signedIn)) {
    return HttpServerResponse.redirect("/sign-in");
  }

  const parallel = yield* Parallel;
  const { origin } = yield* publicUrl;
  const context = yield* Effect.context<SqlClient.SqlClient | Updates | Wakeup>();

  return yield* parallel
    .signIn(origin, searchConnected().pipe(Effect.provide(context), Effect.orDie))
    .pipe(
      Effect.map(({ url }) => HttpServerResponse.redirect(url)),
      Effect.catchTag("ParallelSignInFailed", ({ reason }) =>
        Effect.as(
          Effect.logWarning(`Couldn't start signing in to Parallel: ${reason}`),
          HttpServerResponse.text(
            `Parallel didn't start signing in: ${reason}. Go back to Lumkin and try again in a moment.`,
            { status: 502 },
          ),
        ),
      ),
      Effect.orDie,
    );
});

const SignInRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/connections/google/start", startGoogleSignIn),
  HttpRouter.add("GET", "/connections/google/finish", finishGoogleSignIn),
  HttpRouter.add("GET", "/connections/parallel/start", startParallelSignIn),
);

const Routes = Layer.mergeAll(
  HttpApiBuilder.layer(LumkinApi).pipe(
    Layer.provide([
      SystemHandlers,
      SetupHandlers,
      SignInHandlers,
      ThreadHandlers,
      UpdateHandlers,
      FileHandlers,
      ConnectionHandlers,
      SettingsHandlers,
    ]),
    Layer.provide(SignedInWithSession),
  ),
  Pages,
  SignInRoutes,
  SameOrigin,
);

const EndUpdates = Layer.effectDiscard(
  Effect.flatMap(Updates, ({ end }) => Effect.addFinalizer(() => end)),
);

const RedactedQuery = Layer.succeed(UrlParams.CurrentRedactedNames, [
  ...UrlParams.CurrentRedactedNames.defaultValue(),
  "code",
  "state",
]);

export const Server = EndUpdates.pipe(
  Layer.provideMerge(HttpRouter.serve(Routes).pipe(Layer.provide(RedactedQuery))),
  Layer.provide(Challenges.layerMemory),
);
