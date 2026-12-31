import { ChevronLeft, Lock, Maximize, Minimize } from "lucide";
import { Component, Head, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { Doing, Spot } from "@lumkin/api/live.ts";

import { Flame } from "#components/flame.ts";
import { Icon } from "#components/icons.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { siteOf } from "#domain/sites.ts";
import { words } from "#words.ts";
import { CameraMessage, Look, PointCamera, Screen } from "./point-camera.ts";
import { Heard, LiveBrowser, WatchBrowser } from "./watch-browser.ts";

const Watching = Schema.Literals(["opening", "watching", "lost", "closed"]);

export const LivePageMessage = UiSchema.TaggedEnum({
  Heard: { heard: Heard },
  Looked: { looked: CameraMessage },
  ClickedZoom: {},
});

const doingWords: Record<Doing, string> = {
  open: words.liveOpening,
  tap: words.liveTapping,
  fill: words.liveFilling,
  press: words.livePressing,
  scroll: words.liveScrolling,
  back: words.liveGoingBack,
};

const isFollowing = ({
  look,
  isClose,
}: {
  readonly look: typeof Look.Type;
  readonly isClose: boolean;
}) => look === "follow" && isClose;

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
    address: Schema.NullOr(Schema.String),
    doing: Schema.NullOr(Doing),
    spot: Schema.NullOr(Spot),
    taps: Schema.Int,
    screen: Screen,
    look: Look,
    isClose: Schema.Boolean,
    canZoom: Schema.Boolean,
  }),
  message: LivePageMessage,
}).make({
  init: () => ({
    state: "opening",
    working: true,
    address: null,
    doing: null,
    spot: null,
    taps: 0,
    screen: { width: 1280, height: 900 },
    look: "follow",
    isClose: false,
    canZoom: false,
  }),
  head: ({ model }) => [
    Head.title((model.address === null ? null : siteOf(model.address)) ?? "Lumkin"),
  ],
  update: {
    Heard: ($, { heard }) => {
      switch (heard.type) {
        case "page":
          return $.evolve({
            address: heard.address,
            doing: heard.doing,
            spot: (spot) => (heard.doing === "open" ? null : (heard.at ?? spot)),
            taps: (taps) => (heard.at === null ? taps : taps + 1),
          });
        case "screen":
          return $.evolve({ screen: { width: heard.width, height: heard.height } });
        case "working":
          return $.evolve({ working: heard.working });
        case "drew":
          return $.evolve({ state: "watching" });
        case "lost":
        case "closed":
          return $.evolve({ state: heard.type });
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
  },
  view: (h, { state, working, address, doing, spot, taps, screen, look, isClose, canZoom }) => {
    const { thread, decodes } = h.props;
    const back = thread === "main" ? "/" : `/?thread=${thread}`;
    const site = address === null ? null : siteOf(address);
    const isOpen = decodes && state !== "closed";
    const follows = isFollowing({ look, isClose });
    const isBusy = state === "watching" && working;

    const said =
      state === "opening"
        ? words.threadLoading
        : state === "lost"
          ? words.threadReconnecting
          : !working
            ? words.liveStillOpen
            : doing === null
              ? words.liveLooking
              : doingWords[doing];

    return h.main.class("live-page").children(
      h.header.class("live-bar").children(
        h.a
          .class("live-square")
          .attrs({ href: back, "aria-label": words.nookPageHome })
          .children(Icon(h, ChevronLeft)),
        h.h1.children(
          isOpen && address?.startsWith("https:") === true && Icon(h, Lock),
          h.span.children(isOpen ? (site ?? "") : ""),
        ),
        isOpen &&
          (canZoom || look === "own") &&
          h.button
            .class("live-square")
            .attrs({ type: "button", "aria-label": follows ? words.liveWhole : words.liveFollow })
            .on("click", LivePageMessage.ClickedZoom())
            .children(Icon(h, follows ? Minimize : Maximize)),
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
                  PointCamera({ screen, spot, look }).pipe(
                    Mount.map((looked) => LivePageMessage.Looked({ looked })),
                  ),
                )
                .children(
                  h.div.class("live-screen", state === "opening" && "opening").children(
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
                ),
              h.footer
                .key("strip")
                .class("live-strip", isBusy && "working")
                .children(Flame(h), h.p.attr("role", "status").children(said)),
            ],
    );
  },
});

export const LivePage = LivePageNoDeps.pipe(Component.provide([LiveBrowser.layer]));
