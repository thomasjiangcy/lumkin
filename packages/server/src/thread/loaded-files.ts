import { Context, Effect, Layer } from "effect";

import type { FileStore } from "#files/store.ts";
import { type Loaded, loadFiles } from "./attachments.ts";
import type { Event } from "./events.ts";

export class LoadedFiles extends Context.Service<
  LoadedFiles,
  {
    readonly load: (
      threadId: string,
      events: ReadonlyArray<Event>,
      unopened: ReadonlyArray<string>,
    ) => Effect.Effect<Loaded, never, FileStore>;
    readonly forget: (threadId: string) => Effect.Effect<void>;
  }
>()("lumkin/LoadedFiles") {
  static readonly layerMemory = Layer.sync(LoadedFiles, () => {
    const byThread = new Map<string, Loaded>();

    return {
      load: Effect.fnUntraced(function* (threadId, events, unopened) {
        const loaded = yield* loadFiles(events, byThread.get(threadId), unopened);

        byThread.set(threadId, loaded);
        return loaded;
      }),
      forget: (threadId) => Effect.sync(() => byThread.delete(threadId)),
    };
  });
}
