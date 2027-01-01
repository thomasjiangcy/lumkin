import { ChevronLeft, KeyboardOff, Lock, Maximize, Minimize, Undo2 } from "lucide";
import { Command, Component, Head, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Layer, Schema } from "effect";

import { Doing, Field, Spot } from "@lumkin/api/live.ts";

import { Flame } from "#components/flame.ts";
import { Icon } from "#components/icons.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { siteOf } from "#domain/sites.ts";
import { words } from "#words.ts";
import { CameraMessage, Look, PointCamera, Screen } from "./point-camera.ts";
import { AskBrowser, Hands, HideKeyboard, UsePage } from "./use-page.ts";
import { Heard, LiveBrowser, WatchBrowser } from "./watch-browser.ts";

const Watching = Schema.Literals(["opening", "reopening", "watching", "lost", "closed"]);

export const LivePageMessage = UiSchema.TaggedEnum({
  Heard: { heard: Heard },
  Looked: { looked: CameraMessage },
  ClickedZoom: {},
  ClickedTakeOver: {},
  ClickedDone: {},
  ClickedBack: {},
  ClickedHideKeyboard: {},
  Typed: { hands: Hands },
});

const doingWords: Record<Doing, string> = {
  open: words.liveOpening,
  tap: words.liveTapping,
  fill: words.liveFilling,
  press: words.livePressing,
  scroll: words.liveScrolling,
  back: words.liveGoingBack,
};

type Clicked = typeof LivePageMessage.Type;

const isFollowing = ({
  look,
  isClose,
}: {
  readonly look: typeof Look.Type;
  readonly isClose: boolean;
}) => look === "follow" && isClose;

const isWanted = ({
  state,
  needsYou,
  cameToHelp,
  taken,
  asked,
}: {
  readonly state: typeof Watching.Type;
  readonly needsYou: boolean | null;
  readonly cameToHelp: boolean;
  readonly taken: boolean;
  readonly asked: string | null;
}) => state === "watching" && needsYou === true && cameToHelp && !taken && asked === null;

const Instead = (h: Html.H<typeof LivePageMessage.Type>, said: string, back: string) =>
  h.div
    .class("live-instead")
    .attr("role", "status")
    .children(h.p.children(said), h.a.attr("href", back).children(words.nookPageHome));

export const LivePageNoDeps = Html.component({
  name: "LivePage",
  props: Schema.Struct({ thread: ThreadId, decodes: Schema.Boolean }),
  model: Schema.Struct({
    state: Watching,
    working: Schema.Boolean,
    needsYou: Schema.NullOr(Schema.Boolean),
    cameToHelp: Schema.Boolean,
    address: Schema.NullOr(Schema.String),
    doing: Schema.NullOr(Doing),
    spot: Schema.NullOr(Spot),
    taps: Schema.Int,
    screen: Screen,
    look: Look,
    isClose: Schema.Boolean,
    canZoom: Schema.Boolean,
    taken: Schema.Boolean,
    asked: Schema.NullOr(Schema.Literals(["take-over", "hand-back"])),
    isDrawn: Schema.Boolean,
    canGoBack: Schema.Boolean,
    fields: Schema.Array(Field),
    hands: Hands,
  }),
  message: LivePageMessage,
}).make({
  init: () => ({
    state: "opening",
    working: true,
    needsYou: null,
    cameToHelp: false,
    address: null,
    doing: null,
    spot: null,
    taps: 0,
    screen: { width: 1280, height: 900 },
    look: "follow",
    isClose: false,
    canZoom: false,
    taken: false,
    asked: null,
    isDrawn: false,
    canGoBack: false,
    fields: [],
    hands: { typingAbove: null, isKeyboardUp: false },
  }),
  head: ({ model }) => [
    Head.title((model.address === null ? null : siteOf(model.address)) ?? "Lumkin"),
  ],
  update: {
    Heard: ($, { heard }) => {
      const helping = (changes: Partial<typeof $.model>) =>
        isWanted({ ...$.model, ...changes })
          ? $.evolve({ ...changes, asked: "take-over" }).run(AskBrowser.make({ ask: "take-over" }))
          : $.evolve(changes);

      switch (heard.type) {
        case "page":
          return $.evolve({
            address: heard.address,
            doing: heard.doing,
            spot: (spot) => (heard.doing === "open" || heard.taken ? null : (heard.at ?? spot)),
            taps: (taps) => (heard.at === null ? taps : taps + 1),
            taken: heard.taken,
            canGoBack: heard.canGoBack,
            cameToHelp: (cameToHelp) => cameToHelp && !heard.taken,
            hands: (hands) => (heard.taken ? hands : { typingAbove: null, isKeyboardUp: false }),
            asked: (asked) => (heard.taken === (asked === "take-over") ? null : asked),
            look: (look) => (heard.taken ? "follow" : look),
          });
        case "screen": {
          const { width, height } = $.model.screen;
          const isSame = heard.width === width && heard.height === height;

          return $.evolve({
            screen: { width: heard.width, height: heard.height },
            isDrawn: (isDrawn) => isDrawn && isSame,
          });
        }
        case "fields":
          return $.evolve({ fields: heard.fields });
        case "working":
          return helping({
            working: heard.working,
            needsYou: heard.needsYou,
            cameToHelp: $.model.cameToHelp || ($.model.needsYou === null && heard.needsYou),
          });
        case "drew":
          return helping({ state: "watching", isDrawn: true });
        case "reopening":
          return $.evolve({ state: "reopening", cameToHelp: true });
        case "lost":
        case "closed":
          return $.evolve({ state: heard.type, asked: null });
      }
    },
    Looked: ($, { looked }) =>
      looked._tag === "Framed"
        ? $.evolve({ isClose: looked.isClose, canZoom: looked.canZoom })
        : $.evolve({ look: "own" }),
    ClickedZoom: ($) => {
      const { screen } = $.model;

      return isFollowing($.model)
        ? $.evolve({ look: "whole" })
        : $.evolve({
            look: "follow",
            spot: (spot) => spot ?? { x: screen.width / 2, y: screen.height / 2 },
          });
    },
    ClickedTakeOver: ($) =>
      $.evolve({ asked: "take-over" }).run(AskBrowser.make({ ask: "take-over" })),
    ClickedDone: ($) => $.evolve({ asked: "hand-back" }).run(AskBrowser.make({ ask: "hand-back" })),
    ClickedBack: ($) => $.run(AskBrowser.make({ ask: "back" })),
    ClickedHideKeyboard: ($) => $.run(Command.asNoop(HideKeyboard.make())),
    Typed: ($, { hands }) => $.evolve({ hands }),
  },
  view: (h, model) => {
    const { state, working, address, doing, spot, taps, screen, look, isClose, canZoom } = model;
    const { needsYou, cameToHelp, taken, asked, isDrawn, canGoBack, fields, hands } = model;
    const { thread, decodes } = h.props;
    const back = thread === "main" ? "/" : `/?thread=${thread}`;
    const site = address === null ? null : siteOf(address);
    const isOpen = decodes && state !== "closed";
    const follows = isFollowing({ look, isClose });
    const isShown = isDrawn && !(cameToHelp && asked === "take-over");
    const isBusy = state === "reopening" || (state === "watching" && working && !taken);

    const said =
      state === "opening"
        ? words.threadLoading
        : state === "reopening"
          ? words.liveReopening
          : state === "lost"
            ? words.threadReconnecting
            : taken
              ? words.liveYours
              : asked === "take-over"
                ? words.liveTakingOver
                : needsYou === true
                  ? words.liveNeedsYou
                  : !working
                    ? words.liveStillOpen
                    : doing === null
                      ? words.liveLooking
                      : doingWords[doing];

    const square = (label: string, icon: Parameters<typeof Icon>[1], clicked: Clicked) =>
      h.button
        .class("live-square")
        .attrs({ type: "button", "aria-label": label })
        .on("click", clicked)
        .children(Icon(h, icon));

    return h.main.class("live-page", taken && "taken").children(
      h.header
        .class("live-bar")
        .children(
          h.a
            .class("live-square")
            .attrs({ href: back, "aria-label": words.nookPageHome })
            .children(Icon(h, ChevronLeft)),
          h.h1.children(
            isOpen && address?.startsWith("https:") === true && Icon(h, Lock),
            h.span.children(isOpen ? (site ?? "") : ""),
          ),
          isOpen &&
            (taken
              ? hands.isKeyboardUp
                ? square(words.liveHideKeyboard, KeyboardOff, LivePageMessage.ClickedHideKeyboard())
                : canGoBack && square(words.liveBack, Undo2, LivePageMessage.ClickedBack())
              : (canZoom || look === "own") &&
                square(
                  follows ? words.liveWhole : words.liveFollow,
                  follows ? Minimize : Maximize,
                  LivePageMessage.ClickedZoom(),
                )),
        ),
      !decodes
        ? Instead(h, words.liveOldBrowser, back)
        : state === "closed"
          ? Instead(h, words.liveClosed, back)
          : [
              h.div
                .key("stage")
                .class("live-stage")
                .onMount(
                  PointCamera({
                    screen,
                    spot,
                    look: taken ? "fill" : look,
                    typingAbove: hands.typingAbove,
                  }).pipe(Mount.map((looked) => LivePageMessage.Looked({ looked }))),
                )
                .children(
                  h.div.class("live-screen", !isShown && "opening").children(
                    h.canvas
                      .attrs({ role: "img", "aria-label": site ?? words.threadLoading })
                      .onMount(
                        WatchBrowser({ thread }).pipe(
                          Mount.map((heard) => LivePageMessage.Heard({ heard })),
                        ),
                      ),
                    spot !== null &&
                      h.span
                        .key("dot")
                        .class("live-dot", !isBusy && "still")
                        .style({ translate: `${spot.x}px ${spot.y}px` })
                        .children(taps > 0 && h.i.key(`ring-${taps}`)),
                  ),
                  taken &&
                    h.div
                      .key("hands")
                      .class("live-hands")
                      .attrs({ tabindex: "-1" })
                      .onMount(
                        UsePage({ screen, fields }).pipe(
                          Mount.map((hands) => LivePageMessage.Typed({ hands })),
                        ),
                      ),
                ),
              h.footer
                .key("strip")
                .class("live-strip", isBusy && "working")
                .children(
                  Flame(h, undefined, taken ? "shut" : "open"),
                  h.p
                    .attr("role", "status")
                    .children(said, taken && h.span.key("unseen").children(words.liveUnseen)),
                  h.button
                    .class("button", "primary")
                    .attr("type", "button")
                    .prop("disabled", state !== "watching" || asked !== null)
                    .on(
                      "click",
                      taken ? LivePageMessage.ClickedDone() : LivePageMessage.ClickedTakeOver(),
                    )
                    .children(taken ? words.liveDone : words.liveTakeOver),
                ),
            ],
    );
  },
});

export const LivePage = LivePageNoDeps.pipe(
  Component.provide([AskBrowser.layer.pipe(Layer.provideMerge(LiveBrowser.layer))]),
);
