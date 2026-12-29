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
import { joinedAt, type Word } from "#transcription/joined.ts";
import { soundIn } from "#transcription/sound.ts";
import {
  NotTranscribed,
  type Part,
  type Recording,
  type Transcribe,
} from "#transcription/transcription.ts";

const secretName = "cloudflare";

const Account = Schema.Struct({
  accountId: Schema.String,
  token: Schema.RedactedFromValue(Schema.String),
});
const SavedAccount = Schema.fromJsonString(Account);

export class CloudflareRefused extends Data.TaggedError("CloudflareRefused") {}

export class CloudflareUnavailable extends Data.TaggedError("CloudflareUnavailable") {}

const TimedWord = Schema.Struct({ word: Schema.String, start: Schema.Finite, end: Schema.Finite });
const Heard = Schema.Struct({
  result: Schema.Struct({
    text: Schema.String,
    segments: Schema.optionalKey(Schema.Array(Schema.Struct({ words: Schema.Array(TimedWord) }))),
  }),
});
const Refusal = Schema.Struct({ errors: Schema.Array(Schema.Struct({ code: Schema.Int })) });

const model = "@cf/openai/whisper-large-v3-turbo";
const dailyAllowanceUsed = 3036;
const accountProblems = new Set([3023, 5035]);
const modelGone = new Set([5007, 5028, 3042]);
const partLasts = 300;
const overlap = 10;
const partsAtOnce = 4;
const largestPart = 16 * 1024 ** 2;
const largestWhole = 25 * 1024 ** 2;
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

  const ask = Effect.fn("cloudflare.ask")(
    function* (audio: Uint8Array) {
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

      return (yield* HttpClientResponse.schemaBodyJson(Heard)(response)).result;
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
  );

  const heardInParts = Effect.fn("cloudflare.heardInParts")(function* (
    recording: Recording,
    part?: Part,
  ) {
    const sound = yield* soundIn(recording);

    if (sound === null) {
      return "";
    }
    const start = part?.start ?? 0;
    const until = Math.min(part?.end ?? Infinity, sound.seconds);
    const count = Math.max(
      1,
      Math.round((until - start) / partLasts),
      Math.ceil(((until - start) * sound.bytesPerSecond) / largestPart),
    );
    const each = (until - start) / count;
    const parts = yield* Effect.forEach(
      Array.from({ length: count }, (_, index) => start + index * each),
      Effect.fnUntraced(function* (cut) {
        const from = Math.max(start, cut - overlap);
        const to = Math.min(until, cut + each + overlap);
        const { text, segments } = yield* ask(yield* sound.between(from, to));

        if (count > 1 && segments === undefined && text.trim() !== "") {
          return yield* new NotTranscribed({ why: "outdated" });
        }
        const words = (segments ?? []).flatMap(({ words }) =>
          words.map(({ word, start, end }) => ({ word, start: from + start, end: from + end })),
        );

        return { cut, text, words };
      }),
      { concurrency: partsAtOnce },
    );
    const [first, ...rest] = parts;

    if (first === undefined || rest.length === 0) {
      return (first?.text ?? "").trim();
    }

    return rest
      .reduce<ReadonlyArray<Word>>(
        (words, part) => joinedAt(words, part.words, part.cut, overlap),
        first.words,
      )
      .map(({ word }) => word)
      .join("")
      .trim();
  });

  const heardWhole = Effect.fn("cloudflare.heardWhole")(function* ({ size, read }: Recording) {
    if (size > largestWhole) {
      return yield* new NotTranscribed({ why: "unusable" });
    }
    const audio = yield* read(0, size).pipe(
      Effect.mapError(() => new NotTranscribed({ why: "unusable" })),
    );

    return (yield* ask(audio)).text.trim();
  });

  return Cloudflare.of({
    account,
    transcribe: Effect.fn("cloudflare.transcribe")(function* (recording, part) {
      return yield* heardInParts(recording, part).pipe(
        Effect.catchTag("SoundError", ({ cause }) =>
          Effect.andThen(
            Effect.logWarning("Couldn't take the sound out of a recording", { cause }),
            part === undefined ? heardWhole(recording) : new NotTranscribed({ why: "unusable" }),
          ),
        ),
        Effect.scoped,
      );
    }),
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
