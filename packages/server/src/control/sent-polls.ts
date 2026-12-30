import { Clock, Effect, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { Control } from "./control.ts";

const SentPoll = Schema.Struct({
  memberId: Id,
  externalId: Schema.String,
  audience: Schema.Literals(["private", "shared"]),
  messageId: Schema.String,
});

export const keepPoll = Effect.fn("control.keepPoll")(function* (
  provider: string,
  pollId: string,
  { memberId, externalId, audience, messageId }: typeof SentPoll.Type,
) {
  const control = yield* Control;

  yield* control`insert into sent_polls ${control.insert({
    provider,
    poll_id: pollId,
    member_id: memberId,
    external_id: externalId,
    audience,
    message_id: messageId,
    created_at: yield* Clock.currentTimeMillis,
  })} on conflict do nothing`;
});

export const findPoll = Effect.fn("control.findPoll")(function* (provider: string, pollId: string) {
  const control = yield* Control;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: SentPoll,
    execute: (id) => control`
      select member_id as memberId, external_id as externalId, audience, message_id as messageId
      from sent_polls where provider = ${provider} and poll_id = ${id}
    `,
  });

  return yield* find(pollId);
});
