import { Duration, Effect, Option, Schema, Stream } from "effect";

import { Environment } from "#environment/environment.ts";
import { FileError as StoreError } from "#files/store.ts";
import { upload } from "#files/uploads.ts";
import { untagged } from "#prompt/tag.ts";
import { notTranscribed } from "#prompt/texts.ts";
import { join } from "#thread/attachments.ts";
import { soundIn } from "#transcription/sound.ts";
import { type Recording, Transcription } from "#transcription/transcription.ts";
import { watch } from "#video/watching.ts";
import { failed } from "./read-file.ts";
import { makeTool, ToolFailed } from "./tool.ts";

const usual = 10;
const most = 20;
const shortestHeard = 2;
const listeningLasts = Duration.minutes(4);

const Seconds = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));

const listen = Effect.fn("video.listen")(function* (
  recording: Recording,
  start: number,
  end: number | undefined,
) {
  const { transcribe } = yield* Transcription;
  const sound = yield* soundIn(recording);

  if (sound === null) {
    return "There's no sound in it.";
  }
  const until = Math.min(end ?? sound.seconds, sound.seconds);

  if (until - start < shortestHeard) {
    return "This part is too short to transcribe.";
  }
  const heard =
    start === 0 && until === sound.seconds
      ? recording
      : yield* Effect.map(sound.between(start, until), (bytes): Recording => ({
          size: bytes.length,
          read: (offset, bytesToRead) =>
            Effect.succeed(bytes.subarray(offset, offset + bytesToRead)),
        }));
  const words = yield* transcribe(heard);

  return words === ""
    ? "No speech was heard in this part."
    : `What's said in this part, transcribed automatically:\n${untagged(words)}`;
}, Effect.scoped);

export const watchVideo = makeTool({
  name: "workspace__watch",
  description:
    "Shows a video as pictures taken across it, each with its time in seconds, and gives the words said in it. Something quick can happen between two pictures, so to look closer, give a start and end around it.",
  parameters: Schema.Struct({
    path: Schema.String.annotate({ description: "Relative to the working folder, or absolute." }),
    start: Schema.optionalKey(
      Seconds.annotate({ description: "Seconds into the video, such as 33.4. Default 0." }),
    ),
    end: Schema.optionalKey(Seconds.annotate({ description: "Default the end of the video." })),
    pictures: Schema.optionalKey(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: most })).annotate({
        description: `How many pictures. Default ${usual}, most ${most}.`,
      }),
    ),
  }),
  replay: "safe",
  readOnly: true,
  run: ({ path, start = 0, end, pictures = usual }) =>
    Effect.gen(function* () {
      if (end !== undefined && end <= start) {
        return yield* new ToolFailed({ message: "The end has to be after the start." });
      }
      const env = yield* Environment;
      const size = yield* Effect.mapError(env.sizeOf(path), failed(path));
      const read = (offset: number, bytesToRead: number) =>
        Effect.map(Stream.runCollect(env.readFile(path, { offset, bytesToRead })), join);
      const part = { start, ...(end === undefined ? {} : { end }) };

      const [watched, words] = yield* Effect.all(
        [
          watch({ size, read }, { ...part, pictures }).pipe(
            Effect.mapError((error) =>
              error._tag === "CantWatch"
                ? new ToolFailed({ message: `${path} ${error.why}.` })
                : failed(path)(error),
            ),
          ),
          listen(
            {
              size,
              read: (offset, bytesToRead) =>
                Effect.mapError(
                  read(offset, bytesToRead),
                  ({ message }) => new StoreError({ reason: "Other", message }),
                ),
            },
            start,
            end,
          ).pipe(
            Effect.catchTags({
              NotTranscribed: ({ why }) => Effect.succeed(notTranscribed[why]),
              SoundError: () => Effect.succeed(notTranscribed.unusable),
            }),
            Effect.timeoutOption(listeningLasts),
            Effect.map(
              Option.getOrElse(
                () => "Transcribing it took too long. Give a start and end for a shorter part.",
              ),
            ),
          ),
        ],
        { concurrency: "unbounded" },
      );
      const { seconds, width, height } = watched;
      const about = `${path} is a video, ${seconds.toFixed(3)} seconds long, ${width}×${height}.`;

      if (start >= seconds) {
        return yield* new ToolFailed({ message: `${about} The start is after that.` });
      }
      if (watched.pictures.length === 0) {
        return yield* new ToolFailed({ message: `${about} No picture could be taken from it.` });
      }
      const shown = yield* Effect.forEach(watched.pictures, ({ at, jpeg }) =>
        Effect.map(upload(Stream.make(jpeg), "image/jpeg"), (file) => [
          { type: "text" as const, text: at.toFixed(3) },
          { type: "file" as const, ...file },
        ]),
      );

      return [
        {
          type: "text" as const,
          text: `${about} This is ${start.toFixed(3)} to ${Math.min(end ?? seconds, seconds).toFixed(3)}, with each picture after its time:`,
        },
        ...shown.flat(),
        { type: "text" as const, text: words },
      ];
    }).pipe(Effect.catchIf((error) => !(error instanceof ToolFailed), Effect.die)),
});
