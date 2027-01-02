import { Command, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";
import { AsyncResult } from "effect/reactivity";

import { LumkinApi } from "@lumkin/api";
import { Id } from "@lumkin/api/ids.ts";

import { ReadFiles, ReadHistory, ReadWorkFile } from "#queries/read-work.ts";
import { words } from "./words.ts";

const Tab = Schema.Literals(["history", "files"]);

const InsideMessage = UiSchema.TaggedEnum({
  Chose: { tab: Tab },
  ChoseFile: { path: Schema.NullOr(Schema.String) },
  BroughtBack: { version: Schema.Int },
  WentBack: {},
});

export class GoBackTo extends Command.Service<GoBackTo>()("work/GoBackTo", {
  args: { id: Id, version: Schema.Int },
  success: InsideMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { work } = yield* HttpApiClient.make(LumkinApi);

      return ({ id, version }) =>
        Effect.as(
          Effect.ignore(work.back({ params: { id }, payload: { version } })),
          InsideMessage.WentBack(),
        );
    }),
  );
}

export const Inside = Html.component({
  name: "Inside",
  props: Schema.Struct({ id: Id, at: Schema.Int, shown: Schema.NullOr(Schema.Int) }),
  model: Schema.Struct({ tab: Tab, path: Schema.NullOr(Schema.String) }),
  message: InsideMessage,
  events: UiSchema.TaggedEnum({ WentBack: {} }),
  queries: {
    history: {
      query: ReadHistory,
      args: ({ props, model }) =>
        model.tab === "history" ? { id: props.id, at: props.at } : undefined,
    },
    files: {
      query: ReadFiles,
      args: ({ props, model }) =>
        model.tab === "files" ? { id: props.id, at: props.at } : undefined,
    },
    file: {
      query: ReadWorkFile,
      args: ({ props, model }) =>
        model.path === null ? undefined : { id: props.id, path: model.path, at: props.at },
    },
  },
}).make({
  init: () => ({ tab: "history", path: null }),
  update: {
    Chose: ($, { tab }) => $.evolve({ tab, path: null }),
    ChoseFile: ($, { path }) => $.evolve({ path }),
    BroughtBack: ($, { version }) => $.run(GoBackTo.make({ id: $.props.id, version })),
    WentBack: ($) => $.emit({ _tag: "WentBack" }),
  },
  view: (h, { tab, path }) => {
    const { history, files, file } = h.queries;

    return h.section
      .class("inside")
      .attr("data-theme", "dark")
      .children(
        h.header.children(
          ...Tab.literals.map((each) =>
            h.button
              .key(each)
              .attrs({ type: "button", "aria-pressed": String(each === tab && path === null) })
              .on("click", InsideMessage.Chose({ tab: each }))
              .children(words[each]),
          ),
          path !== null && h.span.key("path").children(path),
        ),
        tab === "history" &&
          AsyncResult.isSuccess(history) &&
          h.ol
            .key("history")
            .class("past")
            .children(
              ...history.value.map(({ who, text, version }, index) =>
                h.li
                  .key(String(index))
                  .class(who)
                  .children(
                    h.p.children(text),
                    version !== null &&
                      version !== h.props.shown &&
                      h.button
                        .attr("type", "button")
                        .on("click", InsideMessage.BroughtBack({ version }))
                        .children(words.bringBack),
                  ),
              ),
            ),
        tab === "files" &&
          path === null &&
          AsyncResult.isSuccess(files) &&
          (files.value.paths.length === 0
            ? h.p.key("none").class("none").children(words.noFiles)
            : h.ul
                .key("files")
                .class("paths")
                .children(
                  ...files.value.paths.map((each) =>
                    h.li.key(each).children(
                      h.button
                        .attr("type", "button")
                        .on("click", InsideMessage.ChoseFile({ path: each }))
                        .children(each),
                    ),
                  ),
                  files.value.more && h.li.key("more").children(words.moreFiles),
                )),
        path !== null &&
          (AsyncResult.isSuccess(file)
            ? h.pre.key("file").attr("tabindex", "0").children(file.value.text)
            : AsyncResult.isFailure(file) &&
              h.p.key("no-file").class("none").children(words.noFile)),
      );
  },
});
