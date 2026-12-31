import { randomUUID } from "node:crypto";

import { type Cause, Effect, Option, Queue, Schema, Stream } from "effect";
import { Socket } from "effect/socket";

import { FromWatcher, pageClosed, type ToBrowser, ToWatcher } from "@lumkin/api/live.ts";
import { updatesWhileSignedIn } from "#login/while-signed-in.ts";
import { threadChanged } from "#thread/events.ts";
import { addToQueue } from "#thread/queue.ts";
import { threadIsWorking } from "#thread/threads.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { BrowserPages } from "./pages.ts";

const textDecoder = new TextDecoder();
const read = Schema.decodeUnknownOption(Schema.fromJsonString(FromWatcher));
const write = Schema.encodeSync(Schema.fromJsonString(ToWatcher));

const returnFrom = Effect.fnUntraced(function* (threadId: string) {
  const { handBack } = yield* BrowserPages;
  const back = yield* handBack(threadId);

  if (back !== null) {
    yield* addToQueue(threadId, { kind: "browser-returned", data: back });
    yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
    yield* threadChanged(threadId);
  }
});

export const watchOver = Effect.fn("browser.watch")(
  function* (socket: Socket.Socket, threadId: string) {
    const { pull } = yield* socket.reader;
    const page = yield* socket.writer;
    const { watchable, tell, takeOver } = yield* BrowserPages;
    const found = yield* watchable(threadId);

    if (Option.isNone(found)) {
      return yield* page.write(new Socket.CloseEvent(pageClosed));
    }
    const watcher = randomUUID();
    const picture = found.value
      .watch(watcher)
      .pipe(
        Stream.runForEach((shown) =>
          page.write(shown instanceof Uint8Array ? shown : write(shown)),
        ),
      );
    const said = yield* Queue.unbounded<FromWatcher, Cause.Done>();
    const passOn = Effect.fnUntraced(function* (messages: ReadonlyArray<FromWatcher>) {
      let before: Array<ToBrowser> = [];

      for (const message of messages) {
        if (message.type !== "take-over" && message.type !== "hand-back") {
          before.push(message);
          continue;
        }
        yield* tell(threadId, watcher, before);
        before = [];
        yield* Effect.forkScoped(
          Effect.uninterruptible(
            message.type === "take-over" ? takeOver(threadId, message.size) : returnFrom(threadId),
          ),
        );
      }
      yield* tell(threadId, watcher, before);
    });
    const answers = Effect.forever(Effect.flatMap(Queue.takeAll(said), passOn));

    yield* pull.pipe(
      Effect.flatMap((messages) =>
        Queue.offerAll(
          said,
          messages.flatMap((message) =>
            Option.toArray(
              read(typeof message === "string" ? message : textDecoder.decode(message)),
            ),
          ),
        ),
      ),
      Effect.forever,
      Effect.ensuring(Queue.end(said)),
      Effect.ignore,
      Effect.forkScoped,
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
