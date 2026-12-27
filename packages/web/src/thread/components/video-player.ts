import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Duration, Effect, Queue, Schema, Stream } from "effect";
import { Download, Film, Maximize2, Minimize2, Pause, Play } from "lucide";

import { Dimensions, lengthOf } from "@lumkin/api/content.ts";
import { Icon } from "#components/icons.ts";
import { DownloadCard, downloading } from "./file-card.ts";
import { pauseOthers } from "./pause-others.ts";
import { SpokenWords } from "./spoken-words.ts";
import { words } from "#words.ts";

export const VideoMessage = UiSchema.TaggedEnum({
  Measured: { seconds: Schema.Finite },
  Appeared: {},
  Buffered: { seconds: Schema.Finite },
  Waited: {},
  Resumed: {},
  Toggled: {},
  Played: { seconds: Schema.Finite },
  Stopped: { seconds: Schema.Finite },
  Sought: { seconds: Schema.Finite },
  ToggledFull: {},
  LeftFull: {},
  Stirred: {},
  Settled: {},
  Failed: {},
});

const bufferedTo = ({ buffered, currentTime }: HTMLVideoElement) => {
  for (let index = 0; index < buffered.length; index++) {
    if (buffered.start(index) <= currentTime && currentTime <= buffered.end(index)) {
      return buffered.end(index);
    }
  }
  return 0;
};

type Phone = HTMLVideoElement & { readonly webkitEnterFullscreen?: () => void };

const settlesAfter = Duration.seconds(2);

const fill = (video: Phone) => {
  const player = video.parentElement;

  return player?.requestFullscreen === undefined
    ? Promise.resolve(video.webkitEnterFullscreen?.())
    : player.requestFullscreen();
};

export const Screen = Mount.makeStream(
  "Screen",
  {
    args: {
      playing: Schema.Boolean,
      sought: Schema.NullOr(Schema.Finite),
      full: Schema.Boolean,
    },
  },
  (video: HTMLVideoElement, _args, changes) =>
    Stream.callback<typeof VideoMessage.Type>(
      Effect.fnUntraced(function* (queue) {
        const tell = (message: typeof VideoMessage.Type) => Queue.offerUnsafe(queue, message);
        const player = video.parentElement ?? video;
        const stirs = yield* Queue.unbounded<void>();
        const stirred = () => {
          tell(VideoMessage.Stirred());
          Queue.offerUnsafe(stirs, undefined);
        };
        const listening = new AbortController();
        const on = (target: EventTarget, name: string, heard: () => void) =>
          target.addEventListener(name, heard, { signal: listening.signal });

        on(video, "loadedmetadata", () => {
          if (Number.isFinite(video.duration)) {
            tell(VideoMessage.Measured({ seconds: video.duration }));
          }
        });
        on(video, "loadeddata", () => tell(VideoMessage.Appeared()));
        for (const name of ["loadeddata", "progress", "suspend", "seeked"]) {
          on(video, name, () => tell(VideoMessage.Buffered({ seconds: bufferedTo(video) })));
        }
        on(video, "waiting", () => tell(VideoMessage.Waited()));
        on(video, "seeking", () => tell(VideoMessage.Waited()));
        for (const name of ["playing", "canplay", "seeked"]) {
          on(video, name, () => tell(VideoMessage.Resumed()));
        }
        on(video, "timeupdate", () => {
          if (!video.paused) {
            tell(VideoMessage.Played({ seconds: video.currentTime }));
          }
        });
        on(video, "play", () => pauseOthers(video));
        on(video, "pause", () =>
          tell(VideoMessage.Stopped({ seconds: video.ended ? 0 : video.currentTime })),
        );
        on(video, "error", () => tell(VideoMessage.Failed()));
        on(video, "webkitendfullscreen", () => tell(VideoMessage.LeftFull()));
        on(document, "fullscreenchange", () => {
          if (document.fullscreenElement !== player) {
            tell(VideoMessage.LeftFull());
          }
        });
        on(player, "pointermove", stirred);
        on(player, "pointerdown", stirred);
        on(player, "keydown", stirred);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            listening.abort();
            video.pause();
          }),
        );

        yield* Stream.fromQueue(stirs).pipe(
          Stream.debounce(settlesAfter),
          Stream.runForEach(() => Effect.sync(() => tell(VideoMessage.Settled()))),
          Effect.forkScoped,
        );

        let full = false;
        let sought: number | null = null;
        yield* Stream.runForEach(changes, (now) =>
          Effect.sync(() => {
            if (now.sought !== null && now.sought !== sought) {
              video.currentTime = now.sought;
            }
            sought = now.sought;
            if (now.full !== full) {
              full = now.full;
              if (full) {
                fill(video).catch(() => tell(VideoMessage.LeftFull()));
              } else if (document.fullscreenElement === player) {
                void document.exitFullscreen();
              }
            }
            if (!now.playing) {
              video.pause();
            } else if (video.paused) {
              stirred();
              video.play().catch((error: unknown) => {
                if (!(error instanceof DOMException && error.name === "AbortError")) {
                  tell(VideoMessage.Failed());
                }
              });
            }
          }),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

export const VideoPlayer = Html.component({
  name: "VideoPlayer",
  props: Schema.Struct({
    hash: Schema.String,
    name: Schema.NullOr(Schema.String),
    seconds: Schema.NullOr(Schema.Int),
    dimensions: Schema.NullOr(Dimensions),
    below: Schema.String,
    words: Schema.NullOr(Schema.String),
    note: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    playing: Schema.Boolean,
    at: Schema.Finite,
    sought: Schema.NullOr(Schema.Finite),
    measured: Schema.NullOr(Schema.Finite),
    appeared: Schema.Boolean,
    buffered: Schema.Finite,
    waiting: Schema.Boolean,
    full: Schema.Boolean,
    settled: Schema.Boolean,
    failed: Schema.Boolean,
  }),
  message: VideoMessage,
}).make({
  init: () => ({
    playing: false,
    at: 0,
    sought: null,
    measured: null,
    appeared: false,
    buffered: 0,
    waiting: false,
    full: false,
    settled: false,
    failed: false,
  }),
  update: {
    Measured: ($, { seconds }) => $.evolve({ measured: seconds }),
    Appeared: ($) => $.evolve({ appeared: true }),
    Buffered: ($, { seconds }) => $.evolve({ buffered: seconds }),
    Waited: ($) => $.evolve({ waiting: true }),
    Resumed: ($) => $.evolve({ waiting: false }),
    Toggled: ($) => $.evolve({ playing: !$.model.playing, settled: false }),
    Played: ($, { seconds }) => $.evolve({ at: seconds, sought: null }),
    Stopped: ($, { seconds }) =>
      $.evolve({ playing: false, waiting: false, at: seconds, sought: null }),
    Sought: ($, { seconds }) => $.evolve({ at: seconds, sought: seconds }),
    ToggledFull: ($) => $.evolve({ full: !$.model.full }),
    LeftFull: ($) => $.evolve({ full: false }),
    Stirred: ($) => $.evolve({ settled: false }),
    Settled: ($) => $.evolve({ settled: true }),
    Failed: ($) => $.evolve({ failed: true, playing: false, full: false }),
  },
  view: (
    h,
    { playing, at, sought, measured, appeared, buffered, waiting, full, settled, failed },
  ) => {
    const { hash, name, seconds, dimensions, below, words: said, note } = h.props;
    const spoken = said !== null || note !== null;
    const total = measured ?? seconds;
    const part = (time: number) =>
      String(total === null || total === 0 ? 0 : Math.min(1, time / total));
    const clock = (time: number) => lengthOf(Math.floor(time));

    const file = { hash, name: name ?? words.filesVideo };

    const shown = failed
      ? DownloadCard(h, { ...file, below }, Film)
      : h.div
          .class(
            "video",
            appeared && "appeared",
            waiting && "waiting",
            playing && settled && "settled",
          )
          .style(
            dimensions === null
              ? {}
              : { "--width": String(dimensions.width), "--height": String(dimensions.height) },
          )
          .attrs({
            role: "group",
            "aria-label": name ?? words.filesVideo,
            "aria-busy": String(waiting),
          })
          .children(
            h.video
              .attrs({ src: `/files/${hash}`, playsinline: "", preload: "metadata" })
              .on("click", VideoMessage.Toggled())
              .onMount(Screen({ playing, sought, full })),
            h.a
              .class("download", "reach", "paper")
              .attrs(downloading(file))
              .children(Icon(h, Download)),
            h.div.class("controls", "paper").children(
              h.button
                .class("play")
                .attrs({
                  type: "button",
                  "aria-label": playing ? words.filesPause : words.filesPlay,
                })
                .on("click", VideoMessage.Toggled())
                .children(Icon(h, playing ? Pause : Play)),
              h.div
                .class("timeline", playing && "moving")
                .style({
                  "--at": part(at),
                  "--buffered": part(buffered),
                })
                .children(
                  h.span.class("handle"),
                  h.input
                    .attrs({
                      type: "range",
                      min: "0",
                      max: String(total ?? 0),
                      step: "0.1",
                      "aria-label": words.filesPosition,
                      "aria-valuetext":
                        total === null
                          ? clock(at)
                          : words.filesPlayed({ at: clock(at), total: clock(total) }),
                    })
                    .value(String(at))
                    .on("input", ({ value }) => VideoMessage.Sought({ seconds: Number(value) })),
                ),
              total !== null &&
                h.span.class("length").children(at === 0 ? clock(total) : clock(at)),
              h.button
                .attrs({
                  type: "button",
                  "aria-label": full ? words.filesLeaveFullScreen : words.filesFullScreen,
                })
                .on("click", VideoMessage.ToggledFull())
                .children(Icon(h, full ? Minimize2 : Maximize2)),
            ),
          );

    return h.div
      .class("video-message", spoken && "bubble", spoken && "filled")
      .children(shown, spoken && SpokenWords(h, { key: "spoken", props: { words: said, note } }));
  },
});
