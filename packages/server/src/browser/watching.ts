import { randomUUID } from "node:crypto";

import { type Cause, Effect, Fiber, Option, Queue, Schema, Stream } from "effect";
import { Socket } from "effect/socket";

import { FromWatcher, pageClosed, type ToBrowser, ToWatcher } from "@lumkin/api/live.ts";
import { updatesWhileSignedIn } from "#login/while-signed-in.ts";
import { carryOn } from "#thread/answers.ts";
import { answerHandOvers, asksToHandOver } from "#thread/asks.ts";
import { addToQueue } from "#thread/queue.ts";
import { threadIsWorking } from "#thread/threads.ts";
import { BrowserPages } from "./pages.ts";

const textDecoder = new TextDecoder();
const read = Schema.decodeUnknownOption(Schema.fromJsonString(FromWatcher));
const write = Schema.encodeSync(Schema.fromJsonString(ToWatcher));

const returnFrom = Effect.fnUntraced(function* (threadId: string) {
  const { handBack } = yield* BrowserPages;
  const back = yield* handBack(threadId);

  if (back !== null) {
    yield* answerHandOvers(threadId, {
      answer: "connected",
      result: "They've been on the page themselves.",
      quiet: true,
    });
    yield* addToQueue(threadId, { kind: "browser-returned", data: back });
    yield* carryOn(threadId);
  }
});

const reopen = Effect.fnUntraced(function* (threadId: string) {
  const wasAsked = yield* answerHandOvers(threadId, {
    answer: "connected",
    result:
      "They're ready to do it now and are waiting, but the page had closed. Open it again, get back to the same step, and ask them with browser__hand_over again.",
  });

  if (wasAsked) {
    yield* carryOn(threadId);
  }

  return wasAsked;
});

export const watchOver = Effect.fn("browser.watch")(
  function* (socket: Socket.Socket, threadId: string) {
    const { pull } = yield* socket.reader;
    const page = yield* socket.writer;
    const { watchable, tell, takeOver } = yield* BrowserPages;
    const said = yield* Queue.unbounded<FromWatcher, Cause.Done>();
    const listening = yield* pull.pipe(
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
    const changes = (yield* updatesWhileSignedIn).pipe(
      Stream.filter((update) => update.type === "thread-changed" && update.threadId === threadId),
      Stream.map(() => undefined),
      (changed) => Stream.concat(Stream.make(undefined), changed),
    );
    const untilOpen = changes.pipe(
      Stream.mapEffect(() => Effect.all([watchable(threadId), threadIsWorking(threadId)])),
      Stream.filter(([open, isWorking]) => Option.isSome(open) || !isWorking),
      Stream.runHead,
      Effect.map(Option.flatMap(([open]) => open)),
    );
    const now = yield* watchable(threadId);
    const isReopening = Option.isNone(now) && (yield* reopen(threadId));

    if (isReopening) {
      yield* page.write(write({ type: "reopening" }));
    }
    const found = isReopening
      ? yield* Effect.raceFirst(untilOpen, Effect.as(Fiber.await(listening), Option.none()))
      : now;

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

    const itsTurn = changes.pipe(
      Stream.mapEffect(() =>
        Effect.all({ working: threadIsWorking(threadId), needsYou: asksToHandOver(threadId) }),
      ),
      Stream.changesWith(
        (before, now) => before.working === now.working && before.needsYou === now.needsYou,
      ),
      Stream.runForEach((turn) => page.write(write({ type: "working", ...turn }))),
    );

    yield* Effect.raceAllFirst([picture, answers, itsTurn]).pipe(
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
