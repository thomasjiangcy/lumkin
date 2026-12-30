import { Effect, Queue } from "effect";

import { answerParent } from "#programs.ts";
import { killWhenOverOrAlone } from "#query/sqlite-memory-workaround.ts";
import { NotAVideo, openVideo } from "./pictures.ts";

export type Start = { readonly size: number };

export type Part = { readonly start: number; readonly end?: number };

export type Ask =
  | ({ readonly do: "watch"; readonly pictures: number; readonly longestSide: number } & Part)
  | { readonly do: "carry-on"; readonly bytes: Uint8Array };

export type Picture = { readonly at: number; readonly jpeg: Uint8Array };

export type Watched = {
  readonly seconds: number;
  readonly width: number;
  readonly height: number;
  readonly pictures: ReadonlyArray<Picture>;
};

export type Answer =
  | { readonly type: "read"; readonly from: number; readonly size: number }
  | { readonly type: "watched"; readonly watched: Watched }
  | { readonly type: "unwatchable"; readonly why: string };

const mostMemory = 1_000_000_000;

type Video = Awaited<ReturnType<typeof openVideo>>;

const picturesOf = async (
  video: Video,
  { start, end, pictures, longestSide }: Extract<Ask, { do: "watch" }>,
) => {
  const until = Math.min(end ?? video.seconds, video.seconds);
  const taken: Array<Picture> = [];

  for (let index = 0; index < pictures && start < until; index++) {
    const at = await video.frameAt(start + ((index + 0.5) * (until - start)) / pictures);

    if (at !== undefined && at !== taken.at(-1)?.at) {
      const jpeg = video.draw(longestSide);

      if (jpeg !== undefined) {
        taken.push({ at, jpeg });
      }
    }
  }

  return taken;
};

export const answer = answerParent<Start, Ask, Answer>(async ({ size }) => {
  await killWhenOverOrAlone(mostMemory);
  const answers = await Effect.runPromise(Queue.unbounded<Answer>());
  const say = (said: Answer) => Queue.offerUnsafe(answers, said);
  let carryOn: (bytes: Uint8Array) => void = () => {};

  const watch = async (ask: Extract<Ask, { do: "watch" }>) => {
    const video = await openVideo(
      size,
      (from, size) =>
        new Promise((resolve) => {
          carryOn = resolve;
          say({ type: "read", from, size });
        }),
    );
    const { seconds, width, height } = video;

    say({
      type: "watched",
      watched: { seconds, width, height, pictures: await picturesOf(video, ask) },
    });
  };

  return (ask) =>
    Effect.sync(() => {
      if (ask.do === "carry-on") {
        carryOn(ask.bytes);
      } else {
        watch(ask).catch((error: unknown) =>
          say({
            type: "unwatchable",
            why: error instanceof NotAVideo ? error.message : "is damaged, and can't be shown",
          }),
        );
      }
    }).pipe(Effect.andThen(Queue.take(answers)));
});
