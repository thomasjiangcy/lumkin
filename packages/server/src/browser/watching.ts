import { randomUUID } from "node:crypto";

import { Effect, Option, Schema, Stream } from "effect";
import { Socket } from "effect/socket";

import { FromWatcher, pageClosed, ToWatcher } from "@lumkin/api/live.ts";
import { updatesWhileSignedIn } from "#login/while-signed-in.ts";
import { threadIsWorking } from "#thread/threads.ts";
import { BrowserPages } from "./pages.ts";

const textDecoder = new TextDecoder();
const read = Schema.decodeUnknownOption(Schema.fromJsonString(FromWatcher));
const write = Schema.encodeSync(Schema.fromJsonString(ToWatcher));

export const watchOver = Effect.fn("browser.watch")(
  function* (socket: Socket.Socket, threadId: string) {
    const { pull } = yield* socket.reader;
    const page = yield* socket.writer;
    const { watchable } = yield* BrowserPages;
    const found = yield* watchable(threadId);

    if (Option.isNone(found)) {
      return yield* page.write(new Socket.CloseEvent(pageClosed));
    }
    const { watch, tell } = found.value.browser;
    const watcher = randomUUID();
    const picture = watch(watcher).pipe(
      Stream.runForEach((shown) => page.write(shown instanceof Uint8Array ? shown : write(shown))),
    );
    const answers = pull.pipe(
      Effect.flatMap(
        Effect.forEach((message) =>
          Option.match(read(typeof message === "string" ? message : textDecoder.decode(message)), {
            onNone: () => Effect.void,
            onSome: (message) => tell(watcher, message),
          }),
        ),
      ),
      Effect.forever,
    );
    const isWorking = (yield* updatesWhileSignedIn).pipe(
      Stream.filter((update) => update.type === "thread-changed" && update.threadId === threadId),
      Stream.map(() => undefined),
      (changes) => Stream.concat(Stream.make(undefined), changes),
      Stream.mapEffect(() => threadIsWorking(threadId)),
      Stream.changes,
      Stream.runForEach((working) => page.write(write({ type: "working", working }))),
    );

    yield* Effect.raceAllFirst([picture, answers, isWorking]).pipe(
      Effect.catchTag("Stopped", ({ message }) =>
        Effect.logWarning(`A browser couldn't be watched any more: ${message}`),
      ),
      Effect.ignore,
    );
    yield* page.write(new Socket.CloseEvent(1000));
  },
  Effect.scoped,
  (watching) => Effect.ignore(watching),
);
