import { Clock, Effect, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { Control } from "#control/control.ts";
import type { GroupChat } from "#external/group-members.ts";

export const AskedSetup = Schema.Struct({
  provider: Schema.String,
  externalId: Schema.String,
  messageId: Schema.String,
  at: Schema.Int,
});

export type AskedSetup = typeof AskedSetup.Type;

const Unposted = Schema.Struct({
  nookId: Id,
  name: Schema.String,
  ownerId: Id,
  owner: Schema.NullOr(Schema.String),
  externalId: Schema.String,
  sharedAt: Schema.Int,
});

export type Unposted = typeof Unposted.Type;

export const unpostedNooks = Effect.fn("nooks.unposted")(function* (provider: string) {
  const control = yield* Control;
  const find = SqlSchema.findAll({
    Request: Schema.String,
    Result: Unposted,
    execute: (provider) => control`
      select nook_id as nookId, nooks.name, owner_id as ownerId, members.name as owner,
        external_id as externalId, nook_groups.created_at as sharedAt
      from nook_groups
      join nooks on nooks.id = nook_id and deleted_at is null and changed_at is not null
      join members on members.id = owner_id
      join linked_groups using (provider, external_id)
      where provider = ${provider} and posted_at is null and linked_groups.member_id = owner_id
      order by nook_groups.created_at, nook_id
    `,
  });

  return yield* find(provider);
});

export const recordPosted = Effect.fn("nooks.recordPosted")(function* (
  provider: string,
  { nookId, externalId }: Unposted,
) {
  const control = yield* Control;

  yield* control`
    update nook_groups set posted_at = ${yield* Clock.currentTimeMillis}
    where nook_id = ${nookId} and provider = ${provider} and external_id = ${externalId}
  `;
});

export const recordUnposted = Effect.fn("nooks.recordUnposted")(function* (
  { provider, externalId }: GroupChat,
  nookIds: ReadonlyArray<string>,
) {
  const control = yield* Control;

  yield* control`
    update nook_groups set posted_at = null
    where provider = ${provider} and external_id = ${externalId}
      and ${control.in("nook_id", nookIds)}
  `;
});
