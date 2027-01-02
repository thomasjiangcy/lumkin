import { Effect, Option, Redacted, Schema } from "effect";
import { HttpClientRequest } from "effect/http";

import { ModelKeys } from "#connections/model-keys.ts";
import { googleUrl, listedWith } from "#model/providers/google-api.ts";
import { NotListed } from "#model/providers/source.ts";
import { generatedBy } from "./asking.ts";
import { type ImageSource, NotGenerated, type Picture } from "./source.ts";

const Answer = Schema.Struct({
  steps: Schema.Array(
    Schema.Struct({
      type: Schema.String,
      content: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            type: Schema.String,
            text: Schema.optionalKey(Schema.String),
            data: Schema.optionalKey(Schema.String),
          }),
        ),
      ),
    }),
  ),
});

export const canGenerate = (name: string) => /^gemini-.*(image|banana)/.test(name);

const input = ({ mediaType, data }: Picture) => ({
  type: "image",
  mime_type: mediaType,
  data: Buffer.from(data).toString("base64"),
});

const kept = Effect.flatMap(ModelKeys, ({ keyFor }) =>
  Effect.map(keyFor("google_api"), Option.getOrThrow),
);

export const googleImages: ImageSource<ModelKeys> = {
  defaultModel: "gemini-nano-banana-3",
  isReady: Effect.flatMap(ModelKeys, ({ keyFor }) =>
    Effect.map(keyFor("google_api"), Option.isSome),
  ),
  list: kept.pipe(
    Effect.mapError((cause) => new NotListed({ cause })),
    Effect.flatMap(listedWith),
    Effect.map((models) =>
      models.flatMap(({ name, label }) =>
        canGenerate(name) ? [{ name, ...(label === undefined ? {} : { label }) }] : [],
      ),
    ),
  ),
  generate: (model, { prompt, from, aspectRatio, size }) =>
    Effect.gen(function* () {
      const { key, url = googleUrl } = yield* kept;
      const { steps } = yield* generatedBy(
        "Google",
        Answer,
        HttpClientRequest.post(`${url}/interactions`).pipe(
          HttpClientRequest.setHeaders({
            "x-goog-api-key": Redacted.value(key),
            "api-revision": "2026-05-20",
          }),
          HttpClientRequest.bodyJsonUnsafe({
            model,
            store: false,
            input: [{ type: "text", text: prompt }, ...from.map(input)],
            response_format: {
              type: "image",
              mime_type: "image/png",
              image_size: size ?? "1K",
              ...(aspectRatio === undefined ? {} : { aspect_ratio: aspectRatio }),
            },
          }),
        ),
      );
      const parts = steps.flatMap(({ type, content = [] }) =>
        type === "model_output" ? content : [],
      );
      const data = parts.findLast((part) => part.type === "image")?.data;
      const said = parts.flatMap(({ text = "" }) => (text === "" ? [] : [text])).join(" ");

      return data === undefined
        ? yield* new NotGenerated({
            why: said === "" ? "Google didn't return an image." : `Google said: ${said}`,
          })
        : Buffer.from(data, "base64");
    }),
};
