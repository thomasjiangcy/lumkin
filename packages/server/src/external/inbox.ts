import { randomUUID } from "node:crypto";

import { Clock, Context, Effect, Layer, Option } from "effect";
import { SqlClient } from "effect/sql";

import type { Words } from "@lumkin/words/en.ts";
import { ownerId } from "#people.ts";
import { nowConnected } from "#thread/answers.ts";
import { threadChanged } from "#thread/events.ts";
import { Updates } from "#updates.ts";
import { ownersWords } from "#words.ts";
import type { Arrived, Channel, Sender } from "./channel.ts";
import { deleted } from "./deletions.ts";
import { edited } from "./edits.ts";
import { historyShared, received, receivedInGroup, stopped } from "./messages.ts";
import { sayNoModel } from "./no-model.ts";
import { answersUntagged } from "./overheard.ts";
import { press } from "./presses.ts";
import { nowBlocked } from "./blocking.ts";
import { responded } from "./responses.ts";
import { nameGroup, threadFor } from "./threads.ts";

export type Answer =
  | { readonly kind: "reply"; readonly externalId: string; readonly text: string }
  | { readonly kind: "leave"; readonly externalId: string }
  | { readonly kind: "acknowledge"; readonly id: string; readonly text?: string };

export type ForMember = Exclude<Arrived, { readonly kind: "code" | "poll-vote" }>;

const take = Effect.fn("external.take")(function* (
  channel: Channel,
  arrived: ForMember,
  overheard: Effect.Success<typeof answersUntagged>,
) {
  switch (arrived.kind) {
    case "press":
      return Option.some<Answer>({
        kind: "acknowledge",
        id: arrived.id,
        ...(yield* press(arrived.button)),
      });
    case "blocked": {
      yield* nowBlocked(channel.provider, arrived.externalId, arrived.blocked);
      if (!arrived.blocked) {
        yield* Effect.flatMap(Updates, ({ send }) => send({ type: "sign-ins-changed" }));
      }
      break;
    }
    case "added": {
      const { id, name } = arrived.external;
      const group = yield* threadFor(channel.provider, id, "shared");

      if (name !== undefined) {
        yield* nameGroup(group.id, name);
      }
      yield* nowBlocked(channel.provider, id, false);
      yield* threadChanged(group.threadId);
      break;
    }
    case "edit":
      yield* edited(channel, arrived);
      break;
    case "shared-history":
      yield* historyShared(channel, arrived);
      break;
    case "deleted":
      yield* deleted(channel, arrived);
      break;
    case "response":
      yield* responded(channel, arrived);
      break;
    case "message": {
      yield* nowBlocked(channel.provider, arrived.external.id, false);
      if (yield* stopped(channel, arrived)) {
        return Option.some<Answer>({
          kind: "reply",
          externalId: arrived.external.id,
          text: (yield* ownersWords).threadStopped,
        });
      }
      if (arrived.external.audience === "private") {
        yield* received(channel, arrived);
        yield* sayNoModel(channel.provider, arrived.external);
        break;
      }
      const heard = yield* receivedInGroup(channel, arrived);

      if (Option.isSome(heard)) {
        yield* overheard(heard.value);
      } else {
        yield* sayNoModel(channel.provider, arrived.external);
      }
    }
  }
  return Option.none<Answer>();
});

type Person = Omit<Sender, "is">;

const knowOwner = Effect.fn("external.knowOwner")(function* (
  provider: string,
  { id, name }: Person,
  externalId: string,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into identities ${sql.insert({
      id: randomUUID(),
      person_id: yield* ownerId(),
      provider,
      external_id: id,
      name,
      created_at: yield* Clock.currentTimeMillis,
    })}
    on conflict (provider, external_id) do update
      set person_id = excluded.person_id, name = excluded.name
  `;
  yield* nowBlocked(provider, externalId, false);
});

type Needs = Effect.Services<
  ReturnType<typeof take> | ReturnType<typeof knowOwner> | ReturnType<typeof nowConnected>
>;

export class Inbox extends Context.Service<
  Inbox,
  {
    readonly take: (channel: Channel, arrived: ForMember) => Effect.Effect<Option.Option<Answer>>;
    readonly knowOwner: (
      provider: string,
      person: Person,
      externalId: string,
    ) => Effect.Effect<void>;
    readonly connected: (connection: Channel["connection"]) => Effect.Effect<void>;
    readonly words: Effect.Effect<Words>;
  }
>()("lumkin/external/Inbox") {
  static readonly layer = Layer.effect(
    Inbox,
    Effect.gen(function* () {
      const context = yield* Effect.context<Needs>();
      const overheard = yield* answersUntagged;

      return {
        take: (channel, arrived) =>
          take(channel, arrived, overheard).pipe(Effect.orDie, Effect.provide(context)),
        knowOwner: (provider, person, externalId) =>
          knowOwner(provider, person, externalId).pipe(Effect.orDie, Effect.provide(context)),
        connected: ({ connected, result }) =>
          nowConnected(connected, result).pipe(Effect.orDie, Effect.provide(context)),
        words: Effect.provide(ownersWords, context),
      };
    }),
  );
}
