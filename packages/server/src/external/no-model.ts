import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

import { publicUrl } from "#login/public-url.ts";
import { connected } from "#model/models.ts";
import { sayOnce } from "#thread/own-messages.ts";
import { ownersWords } from "#words.ts";
import type { ExternalThread } from "./channel.ts";
import { findThread } from "./threads.ts";

export const sayNoModel = Effect.fn("external.sayNoModel")(function* (
  provider: string,
  { id, audience }: ExternalThread,
) {
  const linked = yield* findThread(provider, id);

  if (Option.isNone(linked) || (yield* connected)) {
    return;
  }
  const { threadId } = linked.value;
  const sql = yield* SqlClient.SqlClient;
  const [waiting] = yield* sql<{ readonly id: string }>`
    select id from queue where thread_id = ${threadId} and kind = 'message' order by seq limit 1
  `;

  if (waiting === undefined) {
    return;
  }
  const words = yield* ownersWords;
  const { origin } = yield* Effect.orDie(publicUrl);

  yield* sayOnce(
    `no-model:${waiting.id}`,
    threadId,
    audience === "shared"
      ? words.failuresNoModel
      : `${words.failuresNoModel} ${words.failuresConnectModel({ page: origin })}`,
  );
});
