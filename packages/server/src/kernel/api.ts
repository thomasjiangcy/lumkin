import { Data, Duration, Effect, Redacted, Schedule, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpIncomingMessage } from "effect/http";

export class KernelKeyRefused extends Data.TaggedError("KernelKeyRefused")<{
  readonly why: "wrong" | "one-project";
}> {}

export class KernelFailed extends Data.TaggedError("KernelFailed")<{
  readonly message: string;
}> {}

const Usage = Schema.Struct({ credits: Schema.Struct({ remaining_usd: Schema.String }) });

const Made = Schema.Struct({ session_id: Schema.String, cdp_ws_url: Schema.String });

const longest = Duration.minutes(1);
const kept = 60;

const answered = (status: number) =>
  new KernelFailed({ message: `Kernel answered with status ${status}.` });

export const kernelApi = (url: string, client: HttpClient.HttpClient) => {
  const ask = (key: Redacted.Redacted<string>, request: HttpClientRequest.HttpClientRequest) =>
    client.execute(HttpClientRequest.bearerToken(request, Redacted.value(key))).pipe(
      Effect.timeout(longest),
      Effect.catchTags({
        HttpClientError: () => new KernelFailed({ message: "Couldn't reach Kernel." }),
        TimeoutError: () => new KernelFailed({ message: "Kernel took too long to answer." }),
      }),
    );
  const unreadable = () =>
    new KernelFailed({ message: "Kernel answered in a way Lumkin can't read." });

  return {
    creditLeft: Effect.fn("kernel.creditLeft")(function* (key: Redacted.Redacted<string>) {
      const response = yield* ask(key, HttpClientRequest.get(`${url}/org/usage`));

      if (response.status === 401) {
        return yield* new KernelKeyRefused({ why: "wrong" });
      }
      if (response.status === 403) {
        return yield* new KernelKeyRefused({ why: "one-project" });
      }
      if (response.status !== 200) {
        return yield* answered(response.status);
      }
      const { credits } = yield* HttpIncomingMessage.schemaBodyJson(Usage)(response).pipe(
        Effect.mapError(unreadable),
      );

      return Number(credits.remaining_usd) > 0;
    }),
    make: Effect.fn("kernel.make")(function* (key: Redacted.Redacted<string>) {
      const response = yield* ask(
        key,
        HttpClientRequest.post(`${url}/browsers`).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            headless: false,
            timeout_seconds: kept,
            viewport: { width: 1280, height: 900 },
            challenge_handling: { enabled: true },
            proxy: { mode: "auto" },
          }),
        ),
      );

      if (response.status !== 200) {
        return yield* answered(response.status);
      }
      const { session_id, cdp_ws_url } = yield* HttpIncomingMessage.schemaBodyJson(Made)(
        response,
      ).pipe(Effect.mapError(unreadable));

      return { id: session_id, address: cdp_ws_url };
    }),
    remove: Effect.fn("kernel.remove")(
      function* (key: Redacted.Redacted<string>, id: string) {
        const { status } = yield* ask(
          key,
          HttpClientRequest.delete(`${url}/browsers/${encodeURIComponent(id)}`),
        );

        if (status !== 204 && status !== 404) {
          return yield* answered(status);
        }
      },
      Effect.retry({ times: 2, schedule: Schedule.spaced("1 second") }),
    ),
  };
};
