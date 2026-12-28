import { Command } from "@effect/ui";
import { Effect, Stream } from "effect";

import { Id } from "@lumkin/api/ids.ts";

const movedEvent = "nook-moved";

export const moved = () => dispatchEvent(new Event(movedEvent));

export const moves = Stream.suspend(() =>
  Stream.merge(
    Stream.fromEventListener<Event>(window, "popstate"),
    Stream.fromEventListener<Event>(window, movedEvent),
  ),
);

export const GoBack = Command.make("GoBack", { args: { id: Id } }, ({ id }) =>
  Effect.sync(() => {
    if (history.state !== null) {
      return history.back();
    }
    history.replaceState(null, "", `/nooks/${id}`);
    dispatchEvent(new PopStateEvent("popstate"));
  }),
);
