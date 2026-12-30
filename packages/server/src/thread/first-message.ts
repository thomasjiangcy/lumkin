import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import { memberName } from "#control/members.ts";
import { ownersWords } from "#words.ts";
import { sayOnce } from "./own-messages.ts";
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

const hasBegun = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const begun = yield* sql`
    select 1 from events union all select 1 from queue union all select 1 from claims limit 1
  `;

  return begun.length > 0;
});

export const sendFirstMessage = Effect.fn("thread.sendFirstMessage")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threadId = yield* mainThread();
  const text = yield* firstMessage;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      if (!(yield* hasBegun)) {
        yield* sayOnce("first-message", threadId, text);
      }
    }),
  );
});
