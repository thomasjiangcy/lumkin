import { Effect, Option, Schema, Stream } from "effect";

import { Environment } from "#environment/environment.ts";
import { mediaTypeOf } from "#files/media-type.ts";
import { upload } from "#files/uploads.ts";
import { currentImageModel, generate } from "#images/images.ts";
import { aspectRatios, type Picture, sizes } from "#images/source.ts";
import { shrink } from "#pictures/shrinking.ts";
import { join, largestShown } from "#thread/attachments.ts";
import { copyToWorkspace, whereItIs } from "./copy-to-workspace.ts";
import { failed } from "./read-file.ts";
import { AskOwner, makeTool, ToolFailed } from "./tool.ts";

const mostPictures = 14;
const mostBytes = 14 * 1024 ** 2;
const longestSide = 2048;
const taken = new Set(["image/png", "image/jpeg", "image/webp"]);

const pictureAt = Effect.fnUntraced(function* (path: string) {
  const { readFile } = yield* Environment;
  const data = join(yield* Stream.runCollect(readFile(path)).pipe(Effect.mapError(failed(path))));
  const mediaType = Option.getOrElse(mediaTypeOf(data), () => "");

  return mediaType.startsWith("image/") && data.length <= (largestShown(mediaType) ?? 0)
    ? { path, mediaType, data }
    : yield* new ToolFailed({ message: `${path} isn't an image that can be used.` });
});

const ready = Effect.fnUntraced(function* (paths: ReadonlyArray<string>) {
  const pictures = yield* Effect.forEach(new Set(paths), pictureAt);
  const tooMuch = pictures.reduce((size, { data }) => size + data.length, 0) > mostBytes;
  const made = yield* Effect.forEach(pictures, ({ path, mediaType, data }) =>
    !tooMuch && taken.has(mediaType)
      ? Effect.succeed<Picture>({ mediaType, data })
      : shrink(data, longestSide).pipe(
          Effect.map(({ jpeg }): Picture => ({ mediaType: "image/jpeg", data: jpeg })),
          Effect.mapError(() => new ToolFailed({ message: `${path} can't be read.` })),
        ),
  );

  return made.reduce((size, { data }) => size + data.length, 0) > mostBytes
    ? yield* new ToolFailed({ message: "Those images are too big to send together. Use fewer." })
    : made;
});

export const generateImage = (inGroup: boolean) =>
  makeTool({
    name: "images__generate",
    description: [
      "Generates an image from a description, or changes images you give it. You're shown the result, and it's kept in the workspace.",
      "Each one costs the owner money and can take a minute, so make one at a time unless they ask for several, and don't make another just to improve it without asking.",
      inGroup
        ? "If nothing is connected that can, you're told so."
        : "If nothing is connected that can, this shows the owner a card to connect it.",
    ].join(" "),
    parameters: Schema.Struct({
      prompt: Schema.NonEmptyString.annotate({
        description:
          "What to generate, in full sentences: what's in it, where, the style and the light, and any words to write in it. To change an image, say what to change and what to keep.",
      }),
      name: Schema.NonEmptyString.check(Schema.isMaxLength(60)).annotate({
        description: "A short name for the file, without an extension, such as red-fox.",
      }),
      from: Schema.optionalKey(
        Schema.NonEmptyArray(Schema.String).check(Schema.isMaxLength(mostPictures)),
      ).annotate({
        description:
          "Paths of images to change or to take something from, relative to the working folder or absolute.",
      }),
      aspect_ratio: Schema.optionalKey(Schema.Literals(aspectRatios)),
      size: Schema.optionalKey(Schema.Literals(sizes)).annotate({
        description: "1K unless you set it. Bigger costs more, so only for print or fine detail.",
      }),
      send: Schema.optionalKey(Schema.Boolean).annotate({
        description:
          "Sends it to the people in this chat right away. Set it when the image is what they asked for, and leave it out when it's for something else you're making.",
      }),
    }),
    replay: "unsafe",
    execution: "parallel",
    run: ({ prompt, name, from = [], aspect_ratio, size, send }) =>
      Effect.gen(function* () {
        const model = yield* Effect.orDie(currentImageModel);

        if (model === undefined) {
          return yield* inGroup
            ? new ToolFailed({
                message:
                  "Nothing is connected that can generate images. The person who asked can set it up by asking you in their own chat with you.",
              })
            : new AskOwner({ asking: { kind: "images" } });
        }
        const image = yield* generate(model, {
          prompt,
          from: yield* ready(from),
          aspectRatio: aspect_ratio,
          size,
        }).pipe(
          Effect.catchTags({
            NotGenerated: ({ why }) =>
              new ToolFailed({ message: `There's no image. ${why} (${model.name})` }),
            SecretError: Effect.die,
          }),
        );
        const mediaType = Option.getOrElse(mediaTypeOf(image), () => "image/png");
        const stored = yield* Effect.orDie(upload(Stream.succeed(image), mediaType));
        const file = {
          type: "file" as const,
          ...stored,
          name: `${name}.${mediaType.slice("image/".length)}`,
        };
        const where = whereItIs(yield* copyToWorkspace(file));

        return {
          content: [
            {
              type: "text" as const,
              text: `Made with ${model.name}. ${where}${send === true ? " They've been sent it." : " They haven't been sent it."}`,
            },
            file,
          ],
          ...(send === true ? { sent: [file] } : {}),
        };
      }),
  });
