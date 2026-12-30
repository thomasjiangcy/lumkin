import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { changed } from "#automations/automations.ts";
import { privateThread } from "#notifications/place.ts";
import { threadChanged } from "#thread/events.ts";
import { sayOnce } from "#thread/own-messages.ts";
import { ownersWords } from "#words.ts";
import { escaped } from "./markdown.ts";
import { setBlocked } from "./threads.ts";

const Before = Schema.Struct({
  threadId: Id,
  name: Schema.NullOr(Schema.String),
  blocked: Schema.BooleanFromBit,
  shared: Schema.BooleanFromBit,
  waits: Schema.BooleanFromBit,
});

const before = Effect.fnUntraced(function* (provider: string, externalId: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Before,
    execute: (id) => sql`
      select thread_id as threadId, name, blocked_at is not null as blocked,
        audience = 'shared' as shared, exists (
          select 1 from automations where automations.thread_id = external_threads.thread_id
            and made_by = 'owner' and enabled_at is not null and deleted_at is null
            and (trigger ->> 'kind' <> 'time' or trigger ->> 'start' > ${now})
        ) as waits
      from external_threads where provider = ${provider} and external_id = ${id}
    `,
  });

  return yield* find(externalId);
});

const removedFrom = Effect.fnUntraced(function* (threadId: string, group: string | null) {
  const words = yield* ownersWords;
  const now = yield* Clock.currentTimeMillis;

  yield* sayOnce(
    `removed:${threadId}:${now}`,
    yield* privateThread(),
    escaped(
      group === null ? words.scheduleRemovedFromAGroup : words.scheduleRemovedFrom({ group }),
    ),
  );
});

const carryOn = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update automations set enabled_at = ${yield* Clock.currentTimeMillis}
    where thread_id = ${threadId} and made_by = 'owner' and enabled_at is not null
      and deleted_at is null
  `;
  yield* changed;
});

export const nowBlocked = Effect.fn("external.nowBlocked")(function* (
  provider: string,
  externalId: string,
  blocked: boolean,
) {
  const sql = yield* SqlClient.SqlClient;
  const threadId = yield* sql.withTransaction(
    Effect.gen(function* () {
      const chat = Option.getOrUndefined(yield* before(provider, externalId));

      if (chat === undefined || chat.blocked === blocked) {
        return Option.none<string>();
      }
      if (chat.shared && !blocked) {
        yield* carryOn(chat.threadId);
      }
      if (chat.shared && blocked && chat.waits) {
        yield* removedFrom(chat.threadId, chat.name);
      }
      return yield* setBlocked(provider, externalId, blocked);
    }),
  );

  if (Option.isSome(threadId)) {
    yield* threadChanged(threadId.value);
  }
});
