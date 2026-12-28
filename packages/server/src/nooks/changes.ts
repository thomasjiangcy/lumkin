import { Context, Effect, Layer, PubSub, Schema, type Scope, Stream } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { Control } from "#control/control.ts";
import { GroupMembers } from "#external/group-members.ts";
import { Member } from "#member/member.ts";
import { Updates } from "#updates.ts";

type Change = { readonly nookId: string; readonly memberIds: ReadonlyArray<string> };

export class NookChanges extends Context.Service<
  NookChanges,
  {
    readonly tell: (change: Change) => Effect.Effect<void>;
    readonly listen: Effect.Effect<Stream.Stream<Change>, never, Scope.Scope>;
  }
>()("lumkin/NookChanges") {
  static readonly layer = Layer.effect(
    NookChanges,
    Effect.map(PubSub.unbounded<Change>(), (changes) => ({
      tell: (change) => Effect.asVoid(PubSub.publish(changes, change)),
      listen: Effect.map(PubSub.subscribe(changes), Stream.fromSubscription),
    })),
  );
}

const Account = Schema.Struct({
  memberId: Id,
  account: Schema.String,
  provider: Schema.String,
  externalId: Schema.String,
});

const inItsGroups = Effect.fnUntraced(function* (nookId: string) {
  const control = yield* Control;
  const members = yield* GroupMembers;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Account,
    execute: (id) => control`
      select linked_accounts.member_id as memberId, linked_accounts.external_id as account,
        provider, nook_groups.external_id as externalId
      from nook_groups join linked_accounts using (provider)
      where nook_id = ${id}
    `,
  });
  const inIt = yield* Effect.filter(
    yield* find(nookId),
    ({ account, ...group }) => members.has(group, account),
    { concurrency: "unbounded" },
  );

  return inIt.map(({ memberId }) => memberId);
});

export const whoHas = Effect.fn("nooks.whoHas")(function* (nookId: string) {
  const control = yield* Control;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({ id: Id }),
    execute: (id) => control`
      select owner_id as id from nooks where id = ${id}
      union select member_id from nook_access where nook_id = ${id}
    `,
  });

  const direct = (yield* find(nookId)).map(({ id }) => id);

  return [...new Set([...direct, ...(yield* inItsGroups(nookId))])];
});

export const tellNookChanged = Effect.fnUntraced(function* (nookId: string) {
  const { tell } = yield* NookChanges;

  yield* tell({ nookId, memberIds: yield* whoHas(nookId) });
});

export const PassOnNookChanges = Layer.effectDiscard(
  Effect.gen(function* () {
    const { id } = yield* Member;
    const { send } = yield* Updates;
    const changes = yield* (yield* NookChanges).listen;

    yield* changes.pipe(
      Stream.filter(({ memberIds }) => memberIds.includes(id)),
      Stream.runForEach(({ nookId }) => send({ type: "nook-changed", nookId })),
      Effect.forkScoped,
    );
  }),
);
