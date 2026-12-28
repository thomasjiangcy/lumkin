import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";

export const GroupSettings = Schema.Struct({
  "group.ambient_mode": Schema.Boolean,
});

type Values = typeof GroupSettings.Type;
export type GroupKey = keyof Values;

export const groupSettingsAbout: {
  readonly [K in GroupKey]: {
    readonly takes: string;
    readonly description: string;
    readonly default: Values[K];
  };
} = {
  "group.ambient_mode": {
    takes: "true or false",
    description:
      "Whether you also answer messages in this group that don't tag you, when they seem meant for you. When false, you only answer when someone tags you or replies to you.",
    default: false,
  },
};

const isGroupKey = (key: string): key is GroupKey => Object.hasOwn(groupSettingsAbout, key);

export const groupKeys = Object.keys(GroupSettings.fields).filter(isGroupKey);

export const readGroupSettings = Effect.fn("groupSettings.read")(function* (
  externalThreadId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({
      key: Schema.String,
      value: Schema.fromJsonString(Schema.Unknown),
    }),
    execute: (id) => sql`select key, value from group_settings where external_thread_id = ${id}`,
  });
  const stored = new Map(
    (yield* find(externalThreadId)).map(({ key, value }): [string, unknown] => [key, value]),
  );

  return yield* Schema.decodeUnknownEffect(GroupSettings)(
    Object.fromEntries(
      groupKeys.map((key) => {
        const value = stored.get(key);

        return [
          key,
          Schema.is(GroupSettings.fields[key])(value) ? value : groupSettingsAbout[key].default,
        ];
      }),
    ),
  );
});

export const updateGroupSetting = Effect.fn("groupSettings.update")(function* <K extends GroupKey>(
  externalThreadId: string,
  key: K,
  value: Values[K],
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  yield* sql`
    insert into group_settings (external_thread_id, key, value, changed_at)
    values (${externalThreadId}, ${key}, ${JSON.stringify(value)}, ${now})
    on conflict (external_thread_id, key)
      do update set value = excluded.value, changed_at = excluded.changed_at
  `;
});

export const takeOverSettings = Effect.fn("groupSettings.takeOver")(function* (
  from: string,
  to: string,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into group_settings (external_thread_id, key, value, changed_at)
    select ${to}, key, value, changed_at from group_settings where external_thread_id = ${from}
    on conflict (external_thread_id, key) do nothing
  `;
});

export const groupOf = Effect.fn("groupSettings.groupOf")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ id: Id }),
    execute: (id) => sql`
      select id from external_threads where thread_id = ${id} and audience = 'shared'
    `,
  });

  return Option.map(yield* find(threadId), ({ id }) => id);
});
