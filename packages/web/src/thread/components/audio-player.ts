import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";
import { ChevronDown, Pause, Play } from "lucide";

import { lengthOf } from "@lumkin/api/content.ts";
import { Icon } from "#components/icons.ts";

export const AudioMessage = UiSchema.TaggedEnum({
  Measured: { seconds: Schema.Finite },
  Toggled: {},
  Played: { seconds: Schema.Finite },
  Stopped: { seconds: Schema.Finite },
  Failed: {},
  ToggledWords: {},
});

export const Sound = Mount.makeStream(
  "Sound",
  { args: { playing: Schema.Boolean } },
  (audio: HTMLAudioElement, _args, changes) =>
    Stream.callback<typeof AudioMessage.Type>(
      Effect.fnUntraced(function* (queue) {
        const tell = (message: typeof AudioMessage.Type) => () => Queue.offerUnsafe(queue, message);
        const failed = tell(AudioMessage.Failed());
        const heard = {
          loadedmetadata: () =>
            Number.isFinite(audio.duration) &&
            tell(AudioMessage.Measured({ seconds: audio.duration }))(),
          timeupdate: () =>
            audio.paused || tell(AudioMessage.Played({ seconds: audio.currentTime }))(),
          pause: () =>
            tell(AudioMessage.Stopped({ seconds: audio.ended ? 0 : audio.currentTime }))(),
          error: failed,
        };

        for (const [name, listener] of Object.entries(heard)) {
          audio.addEventListener(name, listener);
        }
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            for (const [name, listener] of Object.entries(heard)) {
              audio.removeEventListener(name, listener);
            }
            audio.pause();
          }),
        );
        yield* Stream.runForEach(changes, ({ playing }) =>
          Effect.sync(() => {
            if (!playing) {
              audio.pause();
            } else if (audio.paused) {
              for (const other of document.querySelectorAll("audio")) {
                other.pause();
              }
              audio.play().catch((error: unknown) => {
                if (!(error instanceof DOMException && error.name === "AbortError")) {
                  failed();
                }
              });
            }
          }),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

const shownBeforeFolding = 180;

export const AudioPlayer = Html.component({
  name: "AudioPlayer",
  props: Schema.Struct({
    hash: Schema.String,
    name: Schema.NullOr(Schema.String),
    seconds: Schema.NullOr(Schema.Int),
    words: Schema.NullOr(Schema.String),
    note: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    playing: Schema.Boolean,
    at: Schema.Finite,
    measured: Schema.NullOr(Schema.Finite),
    failed: Schema.Boolean,
    unfolded: Schema.Boolean,
  }),
  message: AudioMessage,
}).make({
  init: () => ({ playing: false, at: 0, measured: null, failed: false, unfolded: false }),
  update: {
    Measured: ($, { seconds }) => $.evolve({ measured: seconds }),
    Toggled: ($) => $.evolve({ playing: !$.model.playing, failed: false }),
    Played: ($, { seconds }) => $.evolve({ at: seconds }),
    Stopped: ($, { seconds }) => $.evolve({ playing: false, at: seconds }),
    ToggledWords: ($) => $.evolve({ unfolded: !$.model.unfolded }),
    Failed: ($) => $.evolve({ playing: false, at: 0, failed: true }),
  },
  view: (h, { playing, at, measured, failed, unfolded }) => {
    const { hash, name, seconds, words, note } = h.props;
    const long = words !== null && words.length > shownBeforeFolding;
    const src = `/files/${hash}`;
    const total = seconds ?? measured;
    const length = total === null ? "" : lengthOf(Math.floor(total));

    return h.div
      .class("bubble", "filled", "audio-player", words !== null && "worded")
      .attrs({ role: "group", "aria-label": name ?? "Audio" })
      .children(
        h.audio
          .attrs({ src, preload: seconds === null ? "metadata" : "none" })
          .onMount(Sound({ playing })),
        h.div.class("player").children(
          h.button
            .class("play")
            .attrs({ type: "button", "aria-label": playing ? "Pause" : "Play" })
            .on("click", AudioMessage.Toggled())
            .children(Icon(h, playing ? Pause : Play)),
          h.div.class("sound").children(
            name !== null &&
              h.a
                .class("name")
                .attrs({
                  href: `${src}?name=${encodeURIComponent(name)}`,
                  download: name,
                  title: name,
                  "aria-label": `Download ${name}`,
                })
                .children(name),
            h.div.class("timeline").children(
              h.span.class("track").style({
                "--played": String(total === null ? 0 : Math.min(1, at / Math.max(1, total))),
              }),
              h.span.class("length").children(at === 0 ? length : lengthOf(Math.floor(at))),
            ),
          ),
        ),
        words !== null && h.p.class("words", long && !unfolded && "folded").children(words),
        long &&
          h.button
            .class("more", unfolded && "open")
            .attrs({ type: "button", "aria-expanded": String(unfolded) })
            .on("click", AudioMessage.ToggledWords())
            .children(unfolded ? "Show less" : "Show all", Icon(h, ChevronDown)),
        note !== null && h.p.class("note").children(note),
        failed && h.p.attr("role", "status").children("Couldn't play this."),
      );
  },
});
