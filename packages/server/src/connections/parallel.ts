import {
  Context,
  Data,
  DateTime,
  Duration,
  Effect,
  FiberHandle,
  Layer,
  Option,
  Redacted,
  Schema,
} from "effect";
import { HttpClient, HttpClientRequest, HttpIncomingMessage } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";

const secretName = "parallel";
const freeName = "parallel.free";
const clientName = "parallel.client";
const appSecret = "parallel.app";

const accountResource = "https://api.parallel.ai/account/service";
const scope = "apps:read apps:create keys:create";
const appName = "Lumkin";

const nameFor = (origin: string) =>
  `${appName} ${new URL(origin).host.replaceAll(/[^A-Za-z0-9 _-]/g, "-")}`.slice(0, 52);

const Free = Schema.fromJsonString(Schema.Struct({ ranOut: Schema.Boolean }));

export type Free = typeof Free.Type;

const Registered = Schema.Struct({ client_id: Schema.String });

const DeviceCode = Schema.Struct({
  device_code: Schema.String,
  verification_uri_complete: Schema.String,
  expires_in: Schema.Finite,
  interval: Schema.Finite,
});

const Polled = Schema.Union([
  Schema.Struct({ access_token: Schema.String }),
  Schema.Struct({ error: Schema.String }),
]);

const Apps = Schema.Struct({
  apps: Schema.Array(Schema.Struct({ app_id: Schema.String, app_name: Schema.String })),
});

const App = Schema.Struct({ app_id: Schema.String });

const Key = Schema.Struct({ raw_api_key: Schema.String });

export class ParallelSignInFailed extends Data.TaggedError("ParallelSignInFailed")<{
  readonly reason: string;
}> {}

const failed = (reason: string) => Effect.fail(new ParallelSignInFailed({ reason }));

export const make = Effect.fn("parallel.make")(function* (urls: {
  readonly platform: string;
  readonly account: string;
}) {
  const secrets = yield* SecretStore;
  const client = yield* HttpClient.HttpClient;
  const ok = HttpClient.filterStatusOk(client);
  const waiting = yield* FiberHandle.make();

  const saveFree = (free: Free) =>
    Schema.encodeEffect(Free)(free).pipe(
      Effect.flatMap((value) => secrets.set(freeName, Redacted.make(value))),
      Effect.catchTag("SchemaError", Effect.die),
    );

  const clientId = Effect.gen(function* () {
    const saved = yield* secrets.get(clientName);
    if (Option.isSome(saved)) {
      return Redacted.value(saved.value);
    }

    const { client_id } = yield* ok
      .execute(
        HttpClientRequest.post(`${urls.platform}/getServiceKeys/register`).pipe(
          HttpClientRequest.bodyJsonUnsafe({ client_name: appName }),
        ),
      )
      .pipe(Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Registered)));
    yield* secrets.set(clientName, Redacted.make(client_id));

    return client_id;
  });

  const approval = (id: string, device: typeof DeviceCode.Type) =>
    Effect.gen(function* () {
      let interval = device.interval;

      while (true) {
        yield* Effect.sleep(Duration.seconds(interval));
        const polled = yield* client
          .execute(
            HttpClientRequest.post(`${urls.platform}/getServiceKeys/token`).pipe(
              HttpClientRequest.bodyUrlParams({
                grant_type: "urn:ietf:params:oauth:grant-type:device_code",
                client_id: id,
                device_code: device.device_code,
              }),
            ),
          )
          .pipe(Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Polled)));

        if ("access_token" in polled) {
          return Redacted.make(polled.access_token);
        }
        if (polled.error === "slow_down") {
          interval += 5;
        } else if (polled.error !== "authorization_pending") {
          return yield* failed(`Parallel said ${polled.error}`);
        }
      }
    }).pipe(
      Effect.timeoutOrElse({
        duration: Duration.seconds(device.expires_in),
        orElse: () => failed("it wasn't approved in time"),
      }),
    );

  const makeKey = Effect.fn("parallel.makeKey")(function* (
    token: Redacted.Redacted<string>,
    name: string,
  ) {
    const account = (request: HttpClientRequest.HttpClientRequest) =>
      ok.execute(HttpClientRequest.bearerToken(request, Redacted.value(token)));
    const { apps } = yield* account(
      HttpClientRequest.get(`${urls.account}/account/service/v1/apps`),
    ).pipe(Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Apps)));
    const saved = Option.map(yield* secrets.get(appSecret), Redacted.value);
    const appId =
      Option.isSome(saved) && apps.some(({ app_id }) => app_id === saved.value)
        ? saved.value
        : (yield* account(
            HttpClientRequest.post(`${urls.account}/account/service/v1/apps`).pipe(
              HttpClientRequest.bodyJsonUnsafe({ app_name: name }),
            ),
          ).pipe(Effect.flatMap(HttpIncomingMessage.schemaBodyJson(App)))).app_id;
    yield* secrets.set(appSecret, Redacted.make(appId));
    const made = DateTime.formatIsoDateUtc(yield* DateTime.now);
    const { raw_api_key } = yield* account(
      HttpClientRequest.post(`${urls.account}/account/service/v1/apps/${appId}/keys`).pipe(
        HttpClientRequest.bodyJsonUnsafe({ api_key_name: `${name} ${made}` }),
      ),
    ).pipe(Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Key)));

    return Redacted.make(raw_api_key);
  });

  const signIn = Effect.fn("parallel.signIn")(function* (
    origin: string,
    connected: Effect.Effect<void>,
  ) {
    const id = yield* clientId.pipe(
      Effect.catchTags({
        HttpClientError: () => failed("Parallel didn't let Lumkin register"),
        SchemaError: () => failed("Parallel didn't let Lumkin register"),
      }),
    );
    const device = yield* ok
      .execute(
        HttpClientRequest.post(`${urls.platform}/getServiceKeys/device/code`).pipe(
          HttpClientRequest.bodyUrlParams({ client_id: id, resource: accountResource, scope }),
        ),
      )
      .pipe(
        Effect.flatMap(HttpIncomingMessage.schemaBodyJson(DeviceCode)),
        Effect.catch(() => failed("Parallel didn't start signing in")),
      );

    yield* FiberHandle.run(
      waiting,
      approval(id, device).pipe(
        Effect.flatMap((token) => makeKey(token, nameFor(origin))),
        Effect.flatMap((key) => secrets.set(secretName, key)),
        Effect.andThen(connected),
        Effect.catch((error) =>
          Effect.logWarning(
            `Signing in to Parallel didn't finish: ${
              error._tag === "ParallelSignInFailed" ? error.reason : error._tag
            }`,
          ),
        ),
        Effect.withSpan("parallel.signedIn"),
      ),
    );

    return { url: device.verification_uri_complete };
  });

  return Parallel.of({
    connect: (key) => secrets.set(secretName, key).pipe(Effect.withSpan("parallel.connect")),
    key: secrets.get(secretName),
    free: secrets.get(freeName).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.succeedNone,
          onSome: (value) => Effect.asSome(Schema.decodeEffect(Free)(Redacted.value(value))),
        }),
      ),
      Effect.catchTag("SchemaError", Effect.die),
    ),
    saveFree: (free) => saveFree(free).pipe(Effect.withSpan("parallel.saveFree")),
    signIn,
    forget: FiberHandle.clear(waiting).pipe(
      Effect.andThen(secrets.remove(secretName)),
      Effect.andThen(secrets.remove(freeName)),
      Effect.withSpan("parallel.forget"),
    ),
  });
});

export class Parallel extends Context.Service<
  Parallel,
  {
    readonly connect: (key: Redacted.Redacted<string>) => Effect.Effect<void, SecretError>;
    readonly key: Effect.Effect<Option.Option<Redacted.Redacted<string>>, SecretError>;
    readonly free: Effect.Effect<Option.Option<Free>, SecretError>;
    readonly saveFree: (free: Free) => Effect.Effect<void, SecretError>;
    readonly signIn: (
      origin: string,
      connected: Effect.Effect<void>,
    ) => Effect.Effect<{ readonly url: string }, ParallelSignInFailed | SecretError>;
    readonly forget: Effect.Effect<void, SecretError>;
  }
>()("lumkin/connections/Parallel") {
  static readonly layerAt = (urls: { readonly platform: string; readonly account: string }) =>
    Layer.effect(Parallel, make(urls));

  static readonly layer = Parallel.layerAt({
    platform: "https://platform.parallel.ai",
    account: "https://api.parallel.ai",
  }).pipe(Layer.provide(FetchHttpClient.layer), Layer.provide(LocalSecrets.layer));
}
