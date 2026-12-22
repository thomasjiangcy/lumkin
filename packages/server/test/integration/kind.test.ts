import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { threadFor } from "#external/threads.ts";
import { claimThread } from "#thread/claims.ts";
import { kindOf } from "#thread/kind.ts";
import { addInput, takeInputs } from "#thread/queue.ts";
import { mainThread, startThread, startThreadOn } from "#thread/threads.ts";
import { toListeners } from "#updates.ts";
import { NewDatabase, owner } from "./new-database.ts";

it.live("counts a thread as shared unless it's known to be only the owner's", () =>
  Effect.gen(function* () {
    const main = yield* mainThread();

    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    const [message] = yield* takeInputs(yield* Effect.flatMap(claimThread(), Effect.fromOption));
    const owners = yield* threadFor("telegram", "42", "private");
    const group = yield* threadFor("telegram", "-100", "shared");

    expect({
      main: yield* kindOf(main),
      forked: yield* kindOf(yield* startThreadOn(message?.id ?? "")),
      private: yield* kindOf(owners.threadId),
      group: yield* kindOf(group.threadId),
      unknown: yield* kindOf(yield* startThread()),
    }).toEqual({
      main: "main",
      forked: "main",
      private: "private",
      group: "shared",
      unknown: "shared",
    });
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);
