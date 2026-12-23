import { Clock, Effect, Option, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { TranscriptionProvider } from "@lumkin/api/providers.ts";
import { Control } from "./control.ts";

const Settings = { "transcription.provider": TranscriptionProvider } as const;

type Key = keyof typeof Settings;

export const sharedSetting = Effect.fn("sharedSettings.read")(function* (key: Key) {
  const control = yield* Control;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ value: Schema.fromJsonString(Settings[key]) }),
    execute: (key) => control`select value from settings where key = ${key}`,
  });

  return Option.map(yield* find(key), ({ value }) => value);
});

export const setShared = Effect.fn("sharedSettings.set")(function* <K extends Key>(
  key: K,
  value: (typeof Settings)[K]["Type"],
) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;

  yield* control`
    insert into settings (key, value, changed_at) values (${key}, ${JSON.stringify(value)}, ${now})
    on conflict (key) do update set value = excluded.value, changed_at = excluded.changed_at
  `;
});

export const clearShared = Effect.fn("sharedSettings.clear")(function* (key: Key) {
  const control = yield* Control;

  yield* control`delete from settings where key = ${key}`;
});
