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
    readonly tellOnceKnown: <E, R>(
      change: Effect.Effect<Change, E, R>,
    ) => Effect.Effect<void, never, R>;
    readonly listen: Effect.Effect<Stream.Stream<Change>, never, Scope.Scope>;
  }
>()("lumkin/NookChanges") {
  static readonly layer = Layer.effect(
    NookChanges,
    Effect.gen(function* () {
      const changes = yield* PubSub.unbounded<Change>();
      const scope = yield* Effect.scope;
      const tell = (change: Change) => Effect.asVoid(PubSub.publish(changes, change));

      return {
        tell,
        tellOnceKnown: (change) =>
          Effect.flatMap(change, tell).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Couldn't tell who has a nook that it changed", cause),
            ),
            Effect.forkIn(scope),
            Effect.asVoid,
          ),
        listen: Effect.map(PubSub.subscribe(changes), Stream.fromSubscription),
      };
    }),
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
        nook_groups.provider, nook_groups.external_id as externalId
      from nook_groups join linked_accounts using (provider)
      join nooks on nooks.id = nook_id
      join linked_groups on linked_groups.provider = nook_groups.provider
        and linked_groups.external_id = nook_groups.external_id
      where nook_id = ${id} and linked_groups.member_id = owner_id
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
  const { tellOnceKnown } = yield* NookChanges;

  yield* tellOnceKnown(Effect.map(whoHas(nookId), (memberIds) => ({ nookId, memberIds })));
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
