import { Effect, Option, Schema } from "effect";
import { HttpClientRequest } from "effect/http";

import { OpenAiApi, openAiUrl } from "#connections/openai-api.ts";
import { openAiListed } from "#model/providers/openai-api.ts";
import { generatedBy } from "./asking.ts";
import { type ImageSource, NotGenerated, type Picture, type Wanted } from "./source.ts";

const Answer = Schema.Struct({
  data: Schema.Array(Schema.Struct({ b64_json: Schema.optionalKey(Schema.String) })),
});

export const canGenerate = (id: string) => /^gpt-image-(?!.*-\d{4}-\d{2}-\d{2}$)/.test(id);

const mostPixels = { "1K": 1024 ** 2, "2K": 2048 ** 2, "4K": 3840 * 2160 };
const step = 16;

export const pixels = ({ aspectRatio, size }: Pick<Wanted, "aspectRatio" | "size">) => {
  if (aspectRatio === undefined && size === undefined) {
    return "auto";
  }
  const [across = 1, down = 1] = (aspectRatio ?? "1:1").split(":").map(Number);
  const unit = Math.sqrt(mostPixels[size ?? "1K"] / (across * down));
  const side = (share: number) => Math.floor((share * unit) / step) * step;

  return `${side(across)}x${side(down)}`;
};

const input = ({ mediaType, data }: Picture) => ({
  image_url: `data:${mediaType};base64,${Buffer.from(data).toString("base64")}`,
});

const connection = Effect.flatMap(OpenAiApi, (openAi) => openAi.connection);

export const openAiImages: ImageSource<OpenAiApi> = {
  defaultModel: "gpt-image-2.6-sunburst",
  isReady: Effect.map(connection, (kept) => Option.exists(kept, ({ url }) => url === openAiUrl)),
  list: Effect.map(openAiListed, (models) =>
    models.flatMap(({ id }) => (canGenerate(id) ? [{ name: id }] : [])),
  ),
  generate: (model, { prompt, from, aspectRatio, size }) =>
    Effect.gen(function* () {
      const { url, key } = Option.getOrThrow(yield* connection);
      const request = HttpClientRequest.post(
        `${url}/images/${from.length === 0 ? "generations" : "edits"}`,
      ).pipe(
        HttpClientRequest.bodyJsonUnsafe({
          model,
          prompt,
          size: pixels({ aspectRatio, size }),
          output_format: "png",
          ...(from.length === 0 ? {} : { images: from.map(input) }),
        }),
      );
      const { data } = yield* generatedBy(
        "OpenAI",
        Answer,
        key === undefined ? request : HttpClientRequest.bearerToken(request, key),
      );
      const image = data[0]?.b64_json;

      return image === undefined
        ? yield* new NotGenerated({ why: "OpenAI didn't return an image." })
        : Buffer.from(image, "base64");
    }),
};
