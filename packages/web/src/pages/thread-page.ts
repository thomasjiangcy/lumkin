import { Command, Route, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { Arrow } from "#components/icons.ts";
import { ThreadView } from "#thread/components/thread-view.ts";

/** The page's address: `?thread=` says which thread is open beside main. */
export const PageRoute = Route.union({
  Main: Route.make("/", { search: { thread: Schema.optional(Schema.Int) } }),
  NotFound: Route.make("/*"),
});
type PageRoute = typeof PageRoute.Type;

const openIn = (route: PageRoute) => (route._tag === "Main" ? (route.search.thread ?? null) : null);

export const ThreadPageMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: PageRoute },
  OpenedThread: { id: Schema.Int },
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
    // The thread open last, still drawn while it slides away.
    last: Schema.NullOr(Schema.Int),
  }),
  message: ThreadPageMessage,
}).make({
  init: ($) => ({ route: $.props.route, pushed: false, last: openIn($.props.route) }),
  subscriptions: ({ model }) => [
    Router.subscription(PageRoute, model.route, (route) =>
      ThreadPageMessage.ChangedRoute({ route }),
    ),
  ],
  update: {
    ChangedRoute: ($, { route }) =>
      $.evolve({
        route,
        last: (last) => openIn(route) ?? last,
        pushed: (pushed) => openIn(route) !== null && pushed,
      }),
    // From main, a new place in history. From another thread, the same place.
    OpenedThread: ($, { id }) => {
      const route = $.model.route;
      const open = openIn(route);

      return route._tag !== "Main" || open === id
        ? $.model
        : $.evolve({ pushed: (pushed) => open === null || pushed }).run(
            Router.patchSearch(
              PageRoute,
              route,
              { thread: id },
              { history: open === null ? "push" : "replace" },
            ).pipe(Command.asNoop),
          );
    },
    ClosedThread: ($) => {
      const route = $.model.route;

      return route._tag !== "Main"
        ? $.model
        : $.run(
            $.model.pushed
              ? Router.Back.make({}).pipe(Command.asNoop)
              : Router.patchSearch(PageRoute, route, { thread: undefined }).pipe(Command.asNoop),
          );
    },
  },
  view: (h, { route, last }) => {
    const { now, timeZone, enterSends } = h.props;
    const open = openIn(route);
    const drawn = open ?? last;

    return h.div
      .class(
        "thread-page",
        open !== null && "has-open",
        open === null && last !== null && "has-closed",
      )
      .children(
        ThreadView(h, {
          key: "main",
          props: { thread: "main", open, now, timeZone, enterSends },
          onEmit: { OpenedThread: ({ id }) => ThreadPageMessage.OpenedThread({ id }) },
        }),
        drawn !== null &&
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
                    key: `thread-${drawn}`,
                    props: { thread: drawn, open: null, now, timeZone, enterSends },
                  }),
                ),
            ),
      );
  },
});
