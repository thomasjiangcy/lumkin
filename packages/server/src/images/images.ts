import { Effect } from "effect";

import { ImageProvider } from "@lumkin/api/providers.ts";
import type { ModelConnections } from "#model/providers.ts";
import { providers } from "#model/providers.ts";
import { readSettings } from "#settings.ts";
import { googleImages } from "./google.ts";
import { openAiImages } from "./openai.ts";
import type { ImageSource, Wanted } from "./source.ts";

export type Provider = typeof ImageProvider.Type;

export const imageSources: Readonly<Record<Provider, ImageSource<ModelConnections>>> = {
  google_api: googleImages,
  openai_api: openAiImages,
};

export const connectedImageProviders = Effect.filter(
  ImageProvider.literals,
  (provider) => imageSources[provider].isReady,
);

export const currentImageModel = Effect.gen(function* () {
  const connected = yield* connectedImageProviders;
  const settings = yield* readSettings();
  const chosen = connected.find((provider) => provider === settings["image_model.provider"]);
  const provider = chosen ?? connected[0];

  return provider === undefined
    ? undefined
    : {
        provider,
        name:
          (chosen === undefined ? "" : settings["image_model.name"]) ||
          imageSources[provider].defaultModel,
      };
});

export const listImageModels = (provider: Provider) =>
  imageSources[provider].list.pipe(
    Effect.timeout("15 seconds"),
    Effect.tapError((cause) =>
      Effect.logWarning(`Couldn't list ${provider}'s image models`, cause),
    ),
    Effect.option,
  );

export const connectedForImages = (provider: Provider) =>
  `The owner connected their ${providers[provider].name}, which generates images from now on. Call images__generate again.`;

export const generate = Effect.fn("images.generate")(function* (
  { provider, name }: { readonly provider: Provider; readonly name: string },
  wanted: Wanted,
) {
  yield* Effect.annotateCurrentSpan({
    "gen_ai.request.model": name,
    "gen_ai.provider.name": provider,
  });

  return yield* imageSources[provider].generate(name, wanted);
});
