import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { ThreadView } from "#thread/components/thread-view.ts";

/** The page with Lumkin: main, which never ends. */
export const ThreadPage = Html.component({
  name: "ThreadPage",
  props: Schema.Struct({
    // When and where the page was opened, for the greeting and for naming days.
    now: Schema.Number,
    timeZone: Schema.String,
    // Whether Enter sends, as with a keyboard. On a phone, Enter starts a new line.
    enterSends: Schema.Boolean,
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => ThreadView(h, { key: "main", props: { ...h.props, thread: "main" } }),
});
