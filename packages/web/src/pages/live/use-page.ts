import { Command, Mount } from "@effect/ui";
import { Effect, Queue, Schema, Stream } from "effect";

import { Field, type PageSize } from "@lumkin/api/live.ts";

import { filled, type Place } from "./camera.ts";
import { Screen } from "./point-camera.ts";
import { touchesOn } from "./touches.ts";
import { isWritten, opensHere, typedFields } from "./typed-fields.ts";
import { LiveBrowser } from "./watch-browser.ts";

const untilSettled = "300 millis";
const lineHeight = 40;
const leastKeyboard = 120;

const sizeOf = (element: Element): PageSize => ({
  width: element.clientWidth,
  height: element.clientHeight,
});

export class AskBrowser extends Command.Service<AskBrowser>()("live/AskBrowser", {
  args: { ask: Schema.Literals(["take-over", "hand-back", "back"]) },
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      LiveBrowser,
      ({ tell }) =>
        ({ ask }) =>
          Effect.sync(() => {
            const stage = document.querySelector(".live-stage");

            if (ask !== "take-over") {
              tell({ type: ask });
            } else if (stage !== null) {
              tell({ type: ask, size: sizeOf(stage) });
            }
          }),
    ),
  );
}

export const HideKeyboard = Command.make("HideKeyboard", {}, () =>
  Effect.sync(() => {
    const letGo = () => {
      if (isWritten(document.activeElement)) {
        document.activeElement.blur();
      }
    };

    letGo();
    requestAnimationFrame(letGo);
  }),
);

export const Hands = Schema.Struct({
  typingAbove: Schema.NullOr(Schema.Finite),
  isKeyboardUp: Schema.Boolean,
});

export const UsePage = Mount.makeStream(
  "UsePage",
  { args: { screen: Screen, fields: Schema.Array(Field) } },
  (hands: HTMLElement, first, changes) =>
    Stream.unwrap(
      Effect.map(LiveBrowser, ({ tell }) =>
        Stream.callback<typeof Hands.Type>(
          Effect.fnUntraced(function* (changed) {
            const sizes = yield* Queue.sliding<PageSize>(1);
            const page = hands.closest<HTMLElement>(".live-page");
            const visible = window.visualViewport;
            let { screen } = first;
            let hand: typeof Hands.Type = { typingAbove: null, isKeyboardUp: false };
            let asked = "";
            let isUsedHere = false;

            const typed = typedFields(hands, tell, () => fit());
            const camera = () =>
              filled(
                { width: hands.clientWidth, height: hands.clientHeight },
                screen,
                hand.typingAbove,
              );
            const layOut = () => {
              const typingAbove = typed.typingAbove();
              const hidden = document.documentElement.clientHeight - (visible?.height ?? Infinity);
              const isKeyboardUp = typingAbove !== null && hidden > leastKeyboard;

              if (typingAbove !== hand.typingAbove || isKeyboardUp !== hand.isKeyboardUp) {
                hand = { typingAbove, isKeyboardUp };
                Queue.offerUnsafe(changed, hand);
              }
              typed.place(camera());
            };
            const fit = () => {
              layOut();
              if (isUsedHere && typed.focused() === undefined) {
                Queue.offerUnsafe(sizes, sizeOf(hands));
              }
            };
            const showVisible = () => {
              page?.style.setProperty("--visible-top", `${visible?.offsetTop ?? 0}px`);
              page?.style.setProperty("--visible-height", `${visible?.height ?? innerHeight}px`);
            };

            const placeOf = ({ clientX, clientY }: MouseEvent): Place => {
              const { left, top } = hands.getBoundingClientRect();

              return { x: clientX - left, y: clientY - top };
            };
            const toScreen = (at: Place): Place => {
              const { scale, x, y } = camera();
              const within = (place: number, length: number) =>
                Math.round(Math.min(length - 1, Math.max(0, place / scale)));

              return { x: within(at.x - x, screen.width), y: within(at.y - y, screen.height) };
            };
            const touches = touchesOn({
              tell,
              toScreen,
              scale: () => camera().scale,
              nextFrame: (run) => requestAnimationFrame(run),
            });
            const fingerOf = (event: PointerEvent) => ({
              id: event.pointerId,
              at: placeOf(event),
              time: event.timeStamp,
            });
            let pointed: Place | null = null;
            const point = (at: Place) => {
              if (pointed === null) {
                requestAnimationFrame(() => {
                  if (pointed !== null) {
                    tell({ type: "move", ...toScreen(pointed) });
                  }
                  pointed = null;
                });
              }
              pointed = at;
            };
            let isPressing = false;
            const press = (event: PointerEvent, down: boolean) => {
              isPressing = down;
              pointed = null;
              tell({ type: "move", ...toScreen(placeOf(event)) });
              tell({ type: "button", down });
            };

            const pressed = (event: PointerEvent) => {
              event.stopPropagation();
              isUsedHere = true;
              fit();
              if (!isWritten(event.target)) {
                hands.focus({ preventScroll: true });
              }
              if (event.pointerType === "touch") {
                touches.down(fingerOf(event), !opensHere(event.target));
              } else if (event.button === 0 && !opensHere(event.target)) {
                press(event, true);
              }
            };
            const moved = (event: PointerEvent) => {
              if (event.pointerType === "touch") {
                touches.moved(fingerOf(event));
              } else if (
                isPressing ||
                (event.target instanceof Node && hands.contains(event.target))
              ) {
                point(placeOf(event));
              }
            };
            const released = (event: PointerEvent) => {
              if (event.pointerType === "touch") {
                touches.up(fingerOf(event));
              } else if (isPressing && event.button === 0) {
                press(event, false);
              }
            };
            const cancelled = (event: PointerEvent) => {
              if (event.pointerType === "touch") {
                touches.cancelled(event.pointerId);
              } else if (isPressing) {
                press(event, false);
              }
            };
            const wheeled = (event: WheelEvent) => {
              event.preventDefault();
              event.stopPropagation();
              const by =
                (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? lineHeight : 1) / camera().scale;

              tell({ type: "wheel", x: event.deltaX * by, y: event.deltaY * by });
            };
            const keyed = (event: KeyboardEvent) => {
              const isNamed = event.key !== "Dead" && event.key !== "Unidentified";

              if (
                event.target !== hands ||
                !isNamed ||
                event.isComposing ||
                event.ctrlKey ||
                event.metaKey ||
                event.altKey
              ) {
                return;
              }
              event.preventDefault();
              tell({ type: "key", key: event.key });
            };
            const holdStill = (event: Event) => event.preventDefault();
            const noMenu = (event: Event) => {
              if (!isWritten(event.target)) {
                event.preventDefault();
              }
            };

            yield* Effect.acquireRelease(
              Effect.sync(() => {
                let isLaidOut = false;
                const resized = new ResizeObserver(() => {
                  isUsedHere ||= isLaidOut;
                  isLaidOut = true;
                  fit();
                });
                const listening = new AbortController();
                const { signal } = listening;

                resized.observe(hands);
                hands.addEventListener("pointerdown", pressed, { signal });
                window.addEventListener("pointermove", moved, { signal });
                window.addEventListener("pointerup", released, { signal });
                window.addEventListener("pointercancel", cancelled, { signal });
                hands.addEventListener("wheel", wheeled, { signal, passive: false });
                hands.addEventListener("keydown", keyed, { signal });
                hands.addEventListener("contextmenu", noMenu, { signal });
                document.addEventListener("touchmove", holdStill, { signal, passive: false });
                visible?.addEventListener("resize", showVisible, { signal });
                visible?.addEventListener("scroll", showVisible, { signal });
                showVisible();
                typed.show(first.fields);
                layOut();

                return () => {
                  resized.disconnect();
                  listening.abort();
                  page?.style.removeProperty("--visible-top");
                  page?.style.removeProperty("--visible-height");
                };
              }),
              (stop) => Effect.sync(stop),
            );
            yield* Stream.fromQueue(sizes).pipe(
              Stream.debounce(untilSettled),
              Stream.runForEach((size) =>
                Effect.sync(() => {
                  const next = `${size.width} ${size.height}`;

                  if (next !== asked && typed.focused() === undefined) {
                    asked = next;
                    tell({ type: "resize", size });
                  }
                }),
              ),
              Effect.forkScoped,
            );
            yield* Stream.runForEach(changes, (next) =>
              Effect.sync(() => {
                ({ screen } = next);
                typed.show(next.fields);
                layOut();
              }),
            );
          }),
        ),
      ),
    ),
);
