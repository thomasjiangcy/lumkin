import { Clock, Data, Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { ModelProvider, providerWords, ReasoningEffort, Settings } from "@lumkin/api";
import { Models } from "#model/models.ts";
import { connectedProviders, type ModelConnections } from "#model/providers.ts";
import { Updates } from "#updates.ts";

/** What the settings in each namespace are about, as the model is told. */
export const namespaces = {
  ui: "What the owner's pages show. Changing these changes nothing you do.",
  model: "The model you think with.",
};

export type Key = keyof typeof Settings.Type & `${keyof typeof namespaces}.${string}`;

/** What a setting's check can look at. */
export type CheckNeeds = ModelConnections | Models | SqlClient.SqlClient;

const checkModel = (name: string, effort: typeof ReasoningEffort.Type | "") =>
  Effect.flatMap(Models, ({ check }) => check(name, effort || undefined)).pipe(
    Effect.mapError((why) => new CantChange({ why })),
  );

/**
 * What each setting takes and does, as the model is told, and its value until the owner changes
 * it.
 */
export const settingsAbout: {
  readonly [K in keyof typeof Settings.Type]: K extends Key
    ? {
        readonly takes: string;
        readonly description: string;
        readonly default: (typeof Settings.Type)[K];
        /** Refuses a value that fits but can't be used now. */
        readonly check?: (
          value: (typeof Settings.Type)[keyof typeof Settings.Type],
        ) => Effect.Effect<void, CantChange, CheckNeeds>;
        /** Set back to their defaults when this one changes. */
        readonly clears?: ReadonlyArray<Key>;
      }
    : never;
} = {
  "ui.show_steps": {
    takes: "true or false",
    description:
      "Whether the owner's page shows the steps you take for each answer: your thoughts, tool calls and what you said between them. When false, it shows only what you're doing while you work, then your answer.",
    default: false,
  },
  "model.provider": {
    takes:
      "claude_plan, chatgpt_plan, anthropic_api or openai_api, once the owner has connected it",
    description:
      "Which of the owner's connected providers you think with, in every thread. Changing it shows the owner a card to confirm the switch, which tells them what it costs, and waits for their answer.",
    default: "",
    check: (provider) =>
      Effect.gen(function* () {
        const connected = yield* Effect.orDie(connectedProviders);

        if (Schema.is(ModelProvider)(provider) && !connected.includes(provider)) {
          return yield* new CantChange({
            why: `The owner hasn't connected their ${providerWords[provider]}, so ask them to with the connect tool. Connected: ${connected.join(", ") || "none"}.`,
          });
        }
      }),
    clears: ["model.name", "model.reasoning_effort"],
  },
  "model.name": {
    takes: "a model's name, as the provider calls it, or empty for the one it was connected with",
    description:
      "Which of the current provider's models you think with, in every thread. Changing it shows the owner a card to confirm the switch, which tells them what it costs, and waits for their answer.",
    default: "",
    check: (name) => (typeof name === "string" ? checkModel(name, "") : Effect.void),
    clears: ["model.reasoning_effort"],
  },
  "model.reasoning_effort": {
    takes: "low, medium, high, xhigh or max, or empty for as the model sees fit",
    description:
      "How hard you think before answering, in every thread. Not every model takes every level. It's set back to empty when the model changes.",
    default: "",
    check: (effort) =>
      Schema.is(ReasoningEffort)(effort)
        ? Effect.flatMap(Effect.orDie(readSettings()), (settings) =>
            checkModel(settings["model.name"], effort),
          )
        : Effect.void,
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
  yield* settingsAbout[setting].check?.(given) ?? Effect.void;
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const before = (yield* readSettings())[setting];
  const clears = before === given ? [] : (settingsAbout[setting].clears ?? []);

  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`
        insert into settings (key, value, changed_at) values (${setting}, ${JSON.stringify(given)}, ${now})
        on conflict (key) do update set value = excluded.value, changed_at = excluded.changed_at
      `;
      if (clears.length > 0) {
        yield* sql`delete from settings where ${sql.in("key", clears)}`;
      }
    }),
  );
  yield* Effect.flatMap(Updates, ({ send }) => send({ type: "settings-changed" }));
  return given;
});
