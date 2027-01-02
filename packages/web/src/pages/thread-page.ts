import { Armchair, ChevronLeft, Hammer, X } from "lucide";
import { Command, Route, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { Id } from "@lumkin/api/ids.ts";

import { Icon } from "#components/icons.ts";
import { words as building } from "#pages/build/words.ts";
import { ReadNooks } from "#queries/read-nooks.ts";
import { ThreadView } from "#thread/components/thread-view.ts";
import { words } from "#words.ts";

export const PageRoute = Route.union({
  Main: Route.make("/", {
    search: { thread: Schema.optional(Id), on: Schema.optional(Id) },
  }),
});
type PageRoute = typeof PageRoute.Type;

const Panel = Schema.Union([Schema.Struct({ thread: Id }), Schema.Struct({ on: Id })]);
type Panel = typeof Panel.Type;

const panelIn = (route: PageRoute): Panel | null =>
  route.search.thread !== undefined
    ? { thread: route.search.thread }
    : route.search.on !== undefined
      ? { on: route.search.on }
      : null;

const searchOf = (panel: Panel | null) => ({
  thread: panel !== null && "thread" in panel ? panel.thread : undefined,
  on: panel !== null && "on" in panel ? panel.on : undefined,
});

const same = (a: Panel | null, b: Panel | null) =>
  JSON.stringify(searchOf(a)) === JSON.stringify(searchOf(b));

export const ThreadPageMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: PageRoute },
  Opened: { panel: Panel },
  StartedThread: { id: Id },
  ClosedThread: {},
});

export const ThreadPage = Html.component({
  name: "ThreadPage",
  props: Schema.Struct({
    route: PageRoute,
    now: Schema.Number,
    timeZone: Schema.String,
    enterSends: Schema.Boolean,
    origin: Schema.String,
  }),
  model: Schema.Struct({
    route: PageRoute,
    pushed: Schema.Boolean,
    last: Schema.NullOr(Panel),
    started: Schema.NullOr(Schema.Struct({ id: Id, on: Id })),
    showings: Schema.Int,
  }),
  message: ThreadPageMessage,
  queries: { nooks: { query: ReadNooks, args: () => ({}) } },
}).make({
  init: ($) => ({
    route: $.props.route,
    pushed: false,
    last: panelIn($.props.route),
    started: null,
    showings: panelIn($.props.route) === null ? 0 : 1,
  }),
  subscriptions: ({ model }) => [
    Router.subscription(PageRoute, model.route, (route) =>
      ThreadPageMessage.ChangedRoute({ route }),
    ),
  ],
  update: {
    ChangedRoute: ($, { route }) =>
      $.evolve({
        route,
        last: (last) => panelIn(route) ?? last,
        pushed: (pushed) => panelIn(route) !== null && pushed,
        showings: (showings) =>
          panelIn(route) !== null && panelIn($.model.route) === null ? showings + 1 : showings,
      }),
    Opened: ($, { panel }) => {
      const route = $.model.route;
      const open = panelIn(route);

      return same(open, panel)
        ? $.model
        : $.evolve({ pushed: (pushed) => open === null || pushed }).run(
            Router.patchSearch(PageRoute, route, searchOf(panel), {
              history: open === null ? "push" : "replace",
            }).pipe(Command.asNoop),
          );
    },
    StartedThread: ($, { id }) => {
      const route = $.model.route;
      const { on } = route.search;

      return on === undefined
        ? $.model
        : $.evolve({ started: { id, on } }).run(
            Router.patchSearch(PageRoute, route, searchOf({ thread: id })).pipe(Command.asNoop),
          );
    },
    ClosedThread: ($) => {
      const route = $.model.route;

      return $.run(
        $.model.pushed
          ? Router.Back.make({}).pipe(Command.asNoop)
          : Router.patchSearch(PageRoute, route, searchOf(null)).pipe(Command.asNoop),
      );
    },
  },
  view: (h, { route, last, started, showings }) => {
    const { now, timeZone, enterSends, origin } = h.props;
    const { nooks } = h.queries;
    const open = panelIn(route);
    const drawn = open ?? last;
    const clock = { now, timeZone, enterSends, origin };
    const panel =
      drawn === null
        ? null
        : "on" in drawn
          ? { key: `on-${drawn.on}`, thread: null, on: drawn.on }
          : started?.id === drawn.thread
            ? { key: `on-${started.on}`, thread: drawn.thread, on: started.on }
            : { key: `thread-${drawn.thread}`, thread: drawn.thread, on: null };

    return h.div
      .class(
        "thread-page",
        open !== null && "has-open",
        open === null && last !== null && "has-closed",
      )
      .children(
        ThreadView(h, {
          key: "main",
          props: {
            ...clock,
            thread: "main",
            on: null,
            open: open !== null && "thread" in open ? open.thread : null,
            showing: open === null ? 0 : null,
          },
          onEmit: {
            OpenedThread: ({ id }) => ThreadPageMessage.Opened({ panel: { thread: id } }),
            OpenedReply: ({ eventId }) => ThreadPageMessage.Opened({ panel: { on: eventId } }),
            StartedThread: () => undefined,
          },
        }),
        h.a
          .class("button", "to-build")
          .attrs({ href: "/build", title: building.title, "aria-label": building.title })
          .children(Icon(h, Hammer)),
        AsyncResult.isSuccess(nooks) &&
          nooks.value !== null &&
          nooks.value.length > 0 &&
          h.a
            .class("button", "to-nooks")
            .attrs({ href: "/nooks", title: words.nooksTitle, "aria-label": words.nooksTitle })
            .children(Icon(h, Armchair)),
        panel !== null &&
          h.div
            .class("thread-slot")
            .attr("inert", open === null ? "" : undefined)
            .children(
              h.div.class("thread-backdrop").on("click", ThreadPageMessage.ClosedThread()),
              h.section
                .class("thread-panel")
                .attr("aria-label", words.threadTitle)
                .children(
                  h.header
                    .class("thread-bar")
                    .children(
                      h.button
                        .class("button", "quiet", "back")
                        .attrs({ type: "button", "aria-label": words.threadBack })
                        .on("click", ThreadPageMessage.ClosedThread())
                        .children(Icon(h, ChevronLeft)),
                      h.h2(words.threadTitle),
                      h.button
                        .class("button", "quiet", "close")
                        .attrs({ type: "button", "aria-label": words.threadClose })
                        .on("click", ThreadPageMessage.ClosedThread())
                        .children(Icon(h, X)),
                    ),
                  ThreadView(h, {
                    key: panel.key,
                    props: {
                      ...clock,
                      thread: panel.thread,
                      on: panel.on,
                      open: null,
                      showing: open === null ? null : showings,
                    },
                    onEmit: {
                      OpenedThread: () => undefined,
                      OpenedReply: () => undefined,
                      StartedThread: ({ id }) => ThreadPageMessage.StartedThread({ id }),
                    },
                  }),
                ),
            ),
      );
  },
});
