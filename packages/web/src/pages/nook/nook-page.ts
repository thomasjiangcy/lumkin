import { Component, Head, Subscription, UiSchema } from "@effect/ui";
import { Button } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";

import { Id } from "@lumkin/api/ids.ts";
import { LiveNook } from "@lumkin/api/nooks.ts";

import { Flame } from "#components/flame.ts";
import { words } from "#words.ts";
import { RunNook } from "./run-nook.ts";
import { NookServer } from "./server.ts";

const Found = Schema.NullOr(LiveNook);
const mostReloads = 3;

export const NookPageMessage = UiSchema.TaggedEnum({
  FoundNook: { nook: Found },
  LoadedNook: {},
  ClickedRefresh: {},
});

const following = (name: "find" | "changes", id: string) =>
  Subscription.make(name, id, (id) =>
    Stream.unwrap(Effect.map(NookServer, (server) => server[name](id))).pipe(
      Stream.map((nook) => NookPageMessage.FoundNook({ nook })),
    ),
  );

const Instead = (h: Html.H<typeof NookPageMessage.Type>, said: string) =>
  h.div
    .class("nook-instead")
    .attr("role", "status")
    .children(h.p.children(said), h.a.attr("href", "/").children(words.nookPageHome));

export const NookPageNoDeps = Html.component({
  name: "NookPage",
  props: Schema.Struct({ id: Id, sealed: Schema.Boolean }),
  model: Schema.Struct({
    nook: Schema.optionalKey(Found),
    shown: Schema.NullOr(Schema.Int),
    times: Schema.Int,
    loaded: Schema.Boolean,
    drawn: Schema.Int,
    settled: Schema.Boolean,
    reloads: Schema.Int,
  }),
  message: NookPageMessage,
}).make({
  init: () => ({ shown: null, times: 0, loaded: false, drawn: 0, settled: false, reloads: 0 }),
  subscriptions: ({ model, props }) => [
    model.nook === undefined && following("find", props.id),
    model.loaded && following("changes", props.id),
  ],
  head: ({ model }) => [Head.title(model.nook?.name ?? "Lumkin")],
  update: {
    FoundNook: ($, { nook }) =>
      $.evolve({
        nook,
        shown: (shown) => shown ?? nook?.version ?? null,
        times: (times) => times + 1,
      }),
    LoadedNook: ($) =>
      !$.model.settled
        ? $.evolve({ loaded: true, settled: true })
        : $.model.reloads === mostReloads
          ? $.model
          : $.evolve({
              drawn: (drawn) => drawn + 1,
              settled: false,
              reloads: (reloads) => reloads + 1,
            }),
    ClickedRefresh: ($) =>
      $.evolve({
        shown: $.model.nook?.version ?? null,
        drawn: (drawn) => drawn + 1,
        settled: false,
        reloads: 0,
      }),
  },
  view: (h, { nook, shown, times, drawn }) => {
    const { id, sealed } = h.props;

    return h.main.class("nook-page").children(
      h.header.class("nook-bar").children(
        h.a.attrs({ href: "/", "aria-label": words.nookPageHome }).children(Flame(h)),
        h.h1.children(nook?.name ?? ""),
        nook !== undefined &&
          nook !== null &&
          nook.version !== shown &&
          Button(h, { props: { type: "button" }, onPress: NookPageMessage.ClickedRefresh() })
            .class("nook-refresh")
            .children(words.nookPageRefresh),
      ),
      nook === undefined
        ? null
        : nook === null
          ? Instead(h, words.nookPageGone)
          : !sealed
            ? Instead(h, words.nookPageOldBrowser)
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
                .onMount(RunNook({ id, version: shown, times })),
    );
  },
});

export const NookPage = NookPageNoDeps.pipe(Component.provide([NookServer.layer]));
