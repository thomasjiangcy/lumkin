import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";
import { Pause, Play } from "lucide";

import { lengthOf } from "@lumkin/api/content.ts";
import { Icon } from "#components/icons.ts";

export const VoiceNoteMessage = UiSchema.TaggedEnum({
  Toggled: {},
  Played: { seconds: Schema.Finite },
  Stopped: { seconds: Schema.Finite },
  Failed: {},
});

export const Sound = Mount.makeStream(
  "Sound",
  { args: { playing: Schema.Boolean } },
  (audio: HTMLAudioElement, _args, changes) =>
    Stream.callback<typeof VoiceNoteMessage.Type>(
      Effect.fnUntraced(function* (queue) {
        const tell = (message: typeof VoiceNoteMessage.Type) => () =>
          Queue.offerUnsafe(queue, message);
        const failed = tell(VoiceNoteMessage.Failed());
        const heard = {
          timeupdate: () =>
            audio.paused || tell(VoiceNoteMessage.Played({ seconds: audio.currentTime }))(),
          pause: () =>
            tell(VoiceNoteMessage.Stopped({ seconds: audio.ended ? 0 : audio.currentTime }))(),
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

export const VoiceNote = Html.component({
  name: "VoiceNote",
  props: Schema.Struct({ hash: Schema.String, seconds: Schema.Int }),
  model: Schema.Struct({ playing: Schema.Boolean, at: Schema.Finite, failed: Schema.Boolean }),
  message: VoiceNoteMessage,
}).make({
  init: () => ({ playing: false, at: 0, failed: false }),
  update: {
    Toggled: ($) => $.evolve({ playing: !$.model.playing, failed: false }),
    Played: ($, { seconds }) => $.evolve({ at: seconds }),
    Stopped: ($, { seconds }) => $.evolve({ playing: false, at: seconds }),
    Failed: ($) => $.evolve({ playing: false, at: 0, failed: true }),
  },
  view: (h, { playing, at, failed }) => {
    const length = lengthOf(h.props);

    return h.div
      .class("bubble", "filled", "voice-note")
      .attrs({ role: "group", "aria-label": `Voice note, ${length}` })
      .children(
        h.audio
          .attrs({ src: `/files/${h.props.hash}`, preload: "none" })
          .onMount(Sound({ playing })),
        h.div.class("player").children(
          h.button
            .class("play")
            .attrs({ type: "button", "aria-label": playing ? "Pause" : "Play" })
            .on("click", VoiceNoteMessage.Toggled())
            .children(Icon(h, playing ? Pause : Play)),
          h.span
            .class("track")
            .style({ "--played": String(Math.min(1, at / Math.max(1, h.props.seconds))) }),
          h.span
            .class("length")
            .children(at === 0 ? length : lengthOf({ seconds: Math.floor(at) })),
        ),
        failed && h.p.attr("role", "status").children("Couldn't play this."),
      );
  },
});
