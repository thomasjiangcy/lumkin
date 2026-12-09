import { Command, Route, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { Arrow } from "#components/icons.ts";
import { ThreadView } from "#thread/components/thread-view.ts";

/**
 * The page's address: `?thread=` says which thread is open beside main, and `?on=` the reply of
 * Lumkin's a thread is to start on, until its first message starts it.
 */
export const PageRoute = Route.union({
  Main: Route.make("/", {
    search: { thread: Schema.optional(Schema.Int), on: Schema.optional(Schema.Int) },
  }),
  NotFound: Route.make("/*"),
});
type PageRoute = typeof PageRoute.Type;

const Panel = Schema.Union([
  Schema.Struct({ thread: Schema.Int }),
  Schema.Struct({ on: Schema.Int }),
]);
type Panel = typeof Panel.Type;

const panelIn = (route: PageRoute): Panel | null =>
  route._tag !== "Main"
    ? null
    : route.search.thread !== undefined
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
  StartedThread: { id: Schema.Int },
  ClosedThread: {},
});

/**
 * The page with Lumkin: main, which never ends, and a thread open beside it. Where there's no room
 * beside main, the thread rises over it as a drawer. A thread stays drawn once closed, so it can
 * slide away.
 */
export const ThreadPage = Html.component({
  name: "ThreadPage",
  props: Schema.Struct({
    route: PageRoute,
    // When and where the page was opened, for the greeting and for naming days.
    now: Schema.Number,
    timeZone: Schema.String,
    // Whether Enter sends, as with a keyboard. On a phone, Enter starts a new line.
    enterSends: Schema.Boolean,
  }),
  model: Schema.Struct({
    route: PageRoute,
    // The open thread was opened from this page, so closing it goes back to where it was opened.
    pushed: Schema.Boolean,
    // What was open last, still drawn while it slides away.
    last: Schema.NullOr(Panel),
    // The thread started here, and the reply it's on, so its view stays the same one once started.
    started: Schema.NullOr(Schema.Struct({ id: Schema.Int, on: Schema.Int })),
    // How many times a thread has been opened beside main.
    showings: Schema.Int,
  }),
  message: ThreadPageMessage,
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
    // From main, a new place in history. From another thread, the same place.
    Opened: ($, { panel }) => {
      const route = $.model.route;
      const open = panelIn(route);

      return route._tag !== "Main" || same(open, panel)
        ? $.model
        : $.evolve({ pushed: (pushed) => open === null || pushed }).run(
            Router.patchSearch(PageRoute, route, searchOf(panel), {
              history: open === null ? "push" : "replace",
            }).pipe(Command.asNoop),
          );
    },
    // In the same place in history, so going back still closes it.
    StartedThread: ($, { id }) => {
      const route = $.model.route;
      const on = route._tag === "Main" ? route.search.on : undefined;

      return route._tag !== "Main" || on === undefined
        ? $.model
        : $.evolve({ started: { id, on } }).run(
            Router.patchSearch(PageRoute, route, searchOf({ thread: id })).pipe(Command.asNoop),
          );
    },
    ClosedThread: ($) => {
      const route = $.model.route;

      return route._tag !== "Main"
        ? $.model
        : $.run(
            $.model.pushed
              ? Router.Back.make({}).pipe(Command.asNoop)
              : Router.patchSearch(PageRoute, route, searchOf(null)).pipe(Command.asNoop),
          );
    },
  },
  view: (h, { route, last, started, showings }) => {
    const { now, timeZone, enterSends } = h.props;
    const open = panelIn(route);
    const drawn = open ?? last;
    const clock = { now, timeZone, enterSends };
    // A thread started here keeps the view it started in.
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
            showing: null,
          },
          onEmit: {
            OpenedThread: ({ id }) => ThreadPageMessage.Opened({ panel: { thread: id } }),
            OpenedReply: ({ eventId }) => ThreadPageMessage.Opened({ panel: { on: eventId } }),
            StartedThread: () => undefined,
          },
        }),
        panel !== null &&
          h.div
            .class("thread-slot")
            .attr("inert", open === null ? "" : undefined)
            .children(
              h.div.class("thread-backdrop").on("click", ThreadPageMessage.ClosedThread()),
              h.section
                .class("thread-panel")
                .attr("aria-label", "Thread")
                .children(
                  h.header
                    .class("thread-bar")
                    .children(
                      h.button
                        .class("button", "quiet", "back")
                        .attrs({ type: "button", "aria-label": "Back to the main thread" })
                        .on("click", ThreadPageMessage.ClosedThread())
                        .children(Arrow(h, "M10 3.5 5.5 8 10 12.5")),
                      h.h2("Thread"),
                      h.button
                        .class("button", "quiet", "close")
                        .attrs({ type: "button", "aria-label": "Close the thread" })
                        .on("click", ThreadPageMessage.ClosedThread())
                        .children(Arrow(h, "M4 4l8 8M12 4l-8 8")),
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
