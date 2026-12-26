import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { memberName } from "#control/members.ts";
import { ownersWords } from "#words.ts";
import { claimForFirstMessage, releaseClaim } from "./claims.ts";
import { appendInTransaction, threadChanged } from "./events.ts";
import { mainThread } from "./threads.ts";

const firstMessage = Effect.gen(function* () {
  const words = yield* ownersWords;
  const name = yield* memberName;
  const hello = name === null ? words.helloTitle : words.helloTitleTo({ name });

  const offers = [
    words.helloRemember,
    words.helloFindOut,
    words.helloPlan,
    words.helloCalendarAndEmail,
  ]
    .map((offer) => `- ${offer}`)
    .join("\n");

  return [hello, words.helloOffer, offers, words.helloStart].join("\n\n");
});

export const sendFirstMessage = Effect.fn("thread.sendFirstMessage")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threadId = yield* mainThread();
  const text = yield* firstMessage;

  const sent = yield* sql.withTransaction(
    Effect.gen(function* () {
      const claim = yield* claimForFirstMessage(threadId);

      if (Option.isNone(claim)) {
        return false;
      }
      yield* appendInTransaction(claim.value, {
        type: "sent",
        data: { content: [{ type: "text", text }] },
      });
      yield* appendInTransaction(claim.value, { type: turnFinished, data: { reason: "done" } });
      yield* releaseClaim(claim.value);

      return true;
    }),
  );

  if (sent) {
    yield* threadChanged(threadId);
  }
});
