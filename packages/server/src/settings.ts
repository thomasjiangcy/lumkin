import { Clock, Data, Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { Settings } from "@lumkin/api";
import { Updates } from "#updates.ts";

export type Key = keyof typeof Settings.Type;

/**
 * What each setting takes and does, as the model is told, and its value until the owner changes
 * it.
 */
export const settingsAbout: {
  readonly [K in Key]: {
    readonly takes: string;
    readonly description: string;
    readonly default: (typeof Settings.Type)[K];
  };
} = {
  showSteps: {
    takes: "true or false",
    description:
      "Whether the owner's page shows the steps you take for each answer: your thoughts, tool calls and what you said between them. When false, it shows only what you're doing while you work, then your answer.",
    default: false,
  },
};

const isKey = (key: string): key is Key => Object.hasOwn(settingsAbout, key);

export const keys = Object.keys(Settings.fields).filter(isKey);

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

export class CantChange extends Data.TaggedError("CantChange")<{ readonly why: string }> {}

/** Each setting, as the owner set it or at its default. */
export const readSettings = Effect.fn("settings.read")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly key: string; readonly value: string }>`
    select key, value from settings
  `;
  const stored = new Map(rows.map(({ key, value }): [string, unknown] => [key, JSON.parse(value)]));

  return yield* Schema.decodeUnknownEffect(Settings)(
    Object.fromEntries(
      keys.map((key) => {
        const value = stored.get(key);
        return [key, Schema.is(Settings.fields[key])(value) ? value : settingsAbout[key].default];
      }),
    ),
  ).pipe(Effect.orDie);
});

/**
 * Sets `key` to `value`, once both are a setting and a value it takes, and tells the pages. A value
 * written as JSON text, such as "true", counts as that value. Returns the value set.
 */
export const changeSetting = Effect.fn("settings.change")(function* (key: string, value: unknown) {
  const setting = keys.find((each) => each === key);
  if (setting === undefined) {
    return yield* new CantChange({ why: `There's no setting called ${key}.` });
  }
  const takes = Schema.is(Settings.fields[setting]);
  const given = [value, ...(typeof value === "string" ? [parsed(value)] : [])].find(takes);
  if (given === undefined) {
    return yield* new CantChange({
      why: `${key} takes ${settingsAbout[setting].takes}, not ${JSON.stringify(value)}.`,
    });
  }
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  yield* sql`
    insert into settings (key, value, changed_at) values (${setting}, ${JSON.stringify(given)}, ${now})
    on conflict (key) do update set value = excluded.value, changed_at = excluded.changed_at
  `;
  yield* Effect.flatMap(Updates, ({ send }) => send({ type: "settings-changed" }));
  return given;
});
