import { ChevronLeft } from "lucide";
import { Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import type { Nook } from "@lumkin/api/nooks.ts";
import { Icon } from "#components/icons.ts";
import { NookArt } from "#components/nook-art.ts";
import { ReadNooks } from "#queries/read-nooks.ts";
import { Updates } from "#queries/updates.ts";
import { words } from "#words.ts";

const from = ({ name }: NonNullable<(typeof Nook.Type)["sharedBy"]>) =>
  name === null ? words.nooksShared : words.nooksFrom({ name });

export const NooksPageNoDeps = Html.component({
  name: "NooksPage",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({}),
  queries: { nooks: { query: ReadNooks, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const { nooks } = h.queries;
    const found = AsyncResult.isSuccess(nooks) ? nooks.value : undefined;

    return h.main
      .class("nooks-page")
      .children(
        h.header.children(
          h.a
            .class("home")
            .attrs({ href: "/", "aria-label": words.nookPageHome })
            .children(Icon(h, ChevronLeft)),
          h.h1.children(words.nooksTitle),
        ),
        found?.length === 0 && h.p.class("none").children(words.nooksNone),
        found === null && h.p.class("none").children(words.nookPageNoAnswer),
        found !== undefined &&
          found !== null &&
          found.length > 0 &&
          h.ul.children(
            ...found.map(({ id, name, scene, sharedBy }) =>
              h.li
                .key(id)
                .children(
                  h.a
                    .attrs({ href: `/nooks/${id}`, title: name })
                    .children(
                      NookArt(h, scene),
                      h.span.children(
                        h.span.class("name").children(name),
                        sharedBy !== null && h.span.class("from").children(from(sharedBy)),
                      ),
                    ),
                ),
            ),
          ),
      );
  },
});

export const NooksPage = NooksPageNoDeps.pipe(
  Component.provide([ReadNooks.layer.pipe(Layer.provide(Updates.layer))]),
);
