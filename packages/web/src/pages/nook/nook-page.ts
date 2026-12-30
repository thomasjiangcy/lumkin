import { ChevronLeft } from "lucide";
import { Command, Component, Head, Mount, Subscription, UiSchema } from "@effect/ui";
import { Button } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";

import { Id } from "@lumkin/api/ids.ts";
import { LiveNook } from "@lumkin/api/nooks.ts";

import { Flame } from "#components/flame.ts";
import { Icon } from "#components/icons.ts";
import { MovingNook } from "#components/nook-art.ts";
import { PlayNook } from "#components/play-nook.ts";
import { words } from "#words.ts";
import { pathIn } from "./address.ts";
import { GoBack, moves } from "./moving.ts";
import { RunNook } from "./run-nook.ts";
import { NookServer } from "./server.ts";

const Found = Schema.NullOr(LiveNook);
const Within = Schema.Literals(["browser", "app", "telegram"]);
const mostReloads = 3;

export const NookPageMessage = UiSchema.TaggedEnum({
  FoundNook: { nook: Found },
  LoadedNook: {},
  FilledNook: {},
  ClickedRefresh: {},
  Moved: { inside: Schema.Boolean },
  ClickedBack: {},
});

const following = (name: "find" | "changes", id: string) =>
  Subscription.make(name, id, (id) =>
    Stream.unwrap(Effect.map(NookServer, (server) => server[name](id))).pipe(
      Stream.map((nook) => NookPageMessage.FoundNook({ nook })),
    ),
  );

const movesIn = (id: string) =>
  Subscription.make("moves", id, (id) =>
    moves.pipe(
      Stream.map(() => undefined),
      Stream.merge(Stream.make(undefined)),
      Stream.map(() => NookPageMessage.Moved({ inside: pathIn(id, location.pathname) !== "/" })),
    ),
  );

const Instead = (h: Html.H<typeof NookPageMessage.Type>, said: string, leads: boolean) =>
  h.div
    .class("nook-instead")
    .attr("role", "status")
    .children(h.p.children(said), leads && h.a.attr("href", "/").children(words.nookPageHome));

export const NookPageNoDeps = Html.component({
  name: "NookPage",
  props: Schema.Struct({ id: Id, sealed: Schema.Boolean, within: Within }),
  model: Schema.Struct({
    nook: Schema.optionalKey(Found),
    shown: Schema.NullOr(Schema.Int),
    times: Schema.Int,
    loaded: Schema.Boolean,
    drawn: Schema.Int,
    settled: Schema.Boolean,
    filled: Schema.Boolean,
    reloads: Schema.Int,
    inside: Schema.Boolean,
  }),
  message: NookPageMessage,
}).make({
  init: () => ({
    shown: null,
    times: 0,
    loaded: false,
    drawn: 0,
    settled: false,
    filled: false,
    reloads: 0,
    inside: false,
  }),
  subscriptions: ({ model, props }) => [
    model.nook === undefined && following("find", props.id),
    model.loaded && following("changes", props.id),
    movesIn(props.id),
  ],
  head: ({ model }) => [Head.title(model.nook?.name ?? "Lumkin")],
  update: {
    Moved: ($, { inside }) => $.evolve({ inside }),
    ClickedBack: ($) => $.run(GoBack.make({ id: $.props.id }).pipe(Command.asNoop)),
    FoundNook: ($, { nook }) =>
      $.evolve({
        nook,
        shown: (shown) => shown ?? nook?.version ?? null,
        times: (times) => times + 1,
      }),
    FilledNook: ($) => $.evolve({ filled: true }),
    LoadedNook: ($) =>
      !$.model.settled
        ? $.evolve({ loaded: true, settled: true })
        : $.model.reloads === mostReloads
          ? $.model
          : $.evolve({
              drawn: (drawn) => drawn + 1,
              settled: false,
              filled: false,
              reloads: (reloads) => reloads + 1,
            }),
    ClickedRefresh: ($) =>
      $.evolve({
        shown: $.model.nook?.version ?? null,
        drawn: (drawn) => drawn + 1,
        settled: false,
        filled: false,
        reloads: 0,
      }),
  },
  view: (h, { nook, shown, times, drawn, filled, inside }) => {
    const { id, sealed, within } = h.props;
    const hasBack = within !== "app" && inside;
    const isNamed = within === "browser" || hasBack;
    const isNewer = nook !== undefined && nook !== null && nook.version !== shown;
    const isOpening = nook !== null && sealed && !filled;

    const page = h.main.class("nook-page").attr("aria-busy", `${isOpening}`);

    return page.children(
      (isNamed || isNewer) &&
        h.header.class("nook-bar").children(
          hasBack
            ? h.button
                .class("nook-back")
                .attrs({ type: "button", "aria-label": words.nookPageBack })
                .on("click", NookPageMessage.ClickedBack())
                .children(Icon(h, ChevronLeft))
            : within === "browser" &&
                h.a.attrs({ href: "/", "aria-label": words.nookPageHome }).children(Flame(h)),
          isNamed && h.h1.children(nook?.name ?? ""),
          isNewer &&
            Button(h, { props: { type: "button" }, onPress: NookPageMessage.ClickedRefresh() })
              .class("nook-refresh")
              .children(words.nookPageRefresh),
        ),
      nook === undefined
        ? null
        : nook === null
          ? Instead(h, words.nookPageGone, within !== "telegram")
          : !sealed
            ? Instead(h, words.nookPageOldBrowser, within !== "telegram")
            : shown !== null &&
              h.iframe
                .key(`nook-${drawn}`)
                .attrs({
                  title: nook.name,
                  src: `/api/nooks/${id}/versions/${shown}/page`,
                  sandbox: "allow-scripts allow-forms",
                  referrerpolicy: "no-referrer",
                })
                .on("load", NookPageMessage.LoadedNook())
                .onMount(
                  RunNook({ id, version: shown, times }).pipe(
                    Mount.map(() => NookPageMessage.FilledNook()),
                  ),
                ),
      isOpening &&
        nook !== undefined &&
        h.div
          .key(`loading-${drawn}`)
          .class("nook-loading")
          .attrs({ role: "img", "aria-label": words.threadLoading })
          .children(MovingNook(h, nook.scene).onMount(PlayNook({ scene: nook.scene }))),
    );
  },
});

export const NookPage = NookPageNoDeps.pipe(Component.provide([NookServer.layer]));
