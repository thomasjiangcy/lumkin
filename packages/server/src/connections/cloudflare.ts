import {
  Clock,
  Context,
  Data,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Schedule,
  Schema,
} from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";
import { NotTranscribed, type Transcribe } from "#transcription/transcription.ts";

const secretName = "cloudflare";

const Account = Schema.Struct({
  accountId: Schema.String,
  token: Schema.RedactedFromValue(Schema.String),
});
const SavedAccount = Schema.fromJsonString(Account);

export class CloudflareRefused extends Data.TaggedError("CloudflareRefused") {}

export class CloudflareUnavailable extends Data.TaggedError("CloudflareUnavailable") {}

const Heard = Schema.Struct({ result: Schema.Struct({ text: Schema.String }) });
const Refusal = Schema.Struct({ errors: Schema.Array(Schema.Struct({ code: Schema.Int })) });

const model = "@cf/openai/whisper-large-v3-turbo";
const dailyAllowanceUsed = 3036;
const accountProblems = new Set([3023, 5035]);
const modelGone = new Set([5007, 5028, 3042]);
const day = Duration.toMillis(Duration.days(1));

const whyNot = (status: number, codes: ReadonlyArray<number>) =>
  codes.includes(dailyAllowanceUsed)
    ? "used-up"
    : codes.some((code) => accountProblems.has(code))
      ? "account"
      : codes.some((code) => modelGone.has(code))
        ? "outdated"
        : status === 401 || status === 403 || status === 404
          ? "refused"
          : status === 408 || status === 429 || status >= 500
            ? "unavailable"
            : "unusable";

const accountShape = /^[0-9a-f]{32}$/;

const make = Effect.fn("cloudflare.make")(function* (url: string) {
  const secrets = yield* SecretStore;
  const client = yield* HttpClient.HttpClient;

  const account = secrets.get(secretName).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: (value) => Effect.asSome(Schema.decodeEffect(SavedAccount)(Redacted.value(value))),
      }),
    ),
    Effect.catchTag("SchemaError", Effect.die),
  );

  return Cloudflare.of({
    account,
    transcribe: Effect.fn("cloudflare.transcribe")(
      function* (audio) {
        const saved = yield* Effect.orDie(account);

        if (Option.isNone(saved)) {
          return yield* new NotTranscribed({ why: "not-connected" });
        }
        const { accountId, token } = saved.value;
        const response = yield* HttpClientRequest.post(
          `${url}/accounts/${accountId}/ai/run/${model}`,
        ).pipe(
          HttpClientRequest.bearerToken(token),
          HttpClientRequest.bodyJsonUnsafe({
            audio: Buffer.from(audio).toString("base64"),
            vad_filter: true,
          }),
          client.execute,
        );

        if (response.status !== 200) {
          const codes = yield* HttpClientResponse.schemaBodyJson(Refusal)(response).pipe(
            Effect.map(({ errors }) => errors.map(({ code }) => code)),
            Effect.orElseSucceed(() => []),
          );

          const why = whyNot(response.status, codes);
          const now = yield* Clock.currentTimeMillis;

          return yield* new NotTranscribed(
            why === "used-up" ? { why, until: (Math.floor(now / day) + 1) * day } : { why },
          );
        }
        const { result } = yield* HttpClientResponse.schemaBodyJson(Heard)(response);

        return result.text.trim();
      },
      Effect.timeout(Duration.minutes(2)),
      Effect.catchTags({
        HttpClientError: () => Effect.fail(new NotTranscribed({ why: "unavailable" })),
        SchemaError: () => Effect.fail(new NotTranscribed({ why: "unavailable" })),
        TimeoutError: () => Effect.fail(new NotTranscribed({ why: "unavailable" })),
      }),
      Effect.retry({
        times: 2,
        while: ({ why }) => why === "unavailable",
        schedule: Schedule.exponential(Duration.seconds(1)),
      }),
    ),
    check: Effect.fn("cloudflare.check")(function* ({ accountId, token }) {
      if (!accountShape.test(accountId)) {
        return yield* new CloudflareRefused();
      }
      const { status } = yield* client
        .execute(
          HttpClientRequest.get(`${url}/accounts/${accountId}/ai/models/search`).pipe(
            HttpClientRequest.setUrlParams({ per_page: "1" }),
            HttpClientRequest.bearerToken(token),
          ),
        )
        .pipe(
          Effect.timeout(Duration.seconds(30)),
          Effect.mapError(() => new CloudflareUnavailable()),
        );

      if (status === 429 || status >= 500) {
        return yield* new CloudflareUnavailable();
      }
      if (status !== 200) {
        return yield* new CloudflareRefused();
      }
    }),
    save: (account) =>
      Effect.flatMap(Schema.encodeEffect(SavedAccount)(account), (value) =>
        secrets.set(secretName, Redacted.make(value)),
      ).pipe(Effect.catchTag("SchemaError", Effect.die)),
    forget: secrets.remove(secretName),
  });
});

export class Cloudflare extends Context.Service<
  Cloudflare,
  {
    readonly account: Effect.Effect<Option.Option<typeof Account.Type>, SecretError>;
    readonly transcribe: Transcribe;
    readonly check: (
      account: typeof Account.Type,
    ) => Effect.Effect<void, CloudflareRefused | CloudflareUnavailable>;
    readonly save: (account: typeof Account.Type) => Effect.Effect<void, SecretError>;
    readonly forget: Effect.Effect<void, SecretError>;
  }
>()("lumkin/connections/Cloudflare") {
  static readonly layerAt = (url: string) =>
    Layer.effect(Cloudflare, make(url)).pipe(
      Layer.provide([LocalSecrets.shared, FetchHttpClient.layer]),
    );

  static readonly layer = Cloudflare.layerAt("https://api.cloudflare.com/client/v4");
}
