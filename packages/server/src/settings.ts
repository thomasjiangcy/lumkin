import { Clock, Data, DateTime, Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { type ImageModel, type MainModel, ReasoningEffort, Settings } from "@lumkin/api";
import { ChannelProvider, ImageProvider, ModelProvider } from "@lumkin/api/providers.ts";
import type { Language } from "@lumkin/words/languages.ts";
import { effortFor } from "#model/model.ts";
import { Models } from "#model/models.ts";
import { connectedProviders, type ModelConnections, providers } from "#model/providers.ts";
import { connectedImageProviders, currentImageModel, listImageModels } from "#images/images.ts";
import { reachable } from "#notifications/reach.ts";
import { Updates } from "#updates.ts";

export const namespaces = {
  ui: "What the owner's pages show. Changing these changes nothing you do.",
  model: "The model you think with.",
  image_model: "The model images__generate uses.",
  locale: "Where the owner is, and the language they read.",
  search: "Searching the web.",
  schedule: "What's set up to happen later.",
  notifications: "How you reach the owner when they haven't just asked you something.",
  releases: "New versions of you.",
};

export const unknownZone = (inGroup: boolean) =>
  inGroup
    ? "The owner's time zone isn't known. Ask them to tell you where they're based in their own chat with you, then to ask again."
    : "The owner's time zone isn't known. Ask them where they're based, save it with settings__update, then try again.";

export type Key = keyof typeof Settings.Type & `${keyof typeof namespaces}.${string}`;

export type CheckNeeds =
  | ModelConnections
  | Models
  | SqlClient.SqlClient
  | Effect.Services<typeof reachable>;

const checkModel = (name: string, effort: typeof ReasoningEffort.Type | "") =>
  Effect.flatMap(Models, ({ check }) => check(name, effort || undefined)).pipe(
    Effect.mapError((why) => new CantChange({ why })),
  );

export const settingsAbout: {
  readonly [K in keyof typeof Settings.Type]: K extends Key
    ? {
        readonly takes: string;
        readonly description: string;
        readonly default: (typeof Settings.Type)[K];
        readonly check?: (
          value: (typeof Settings.Type)[keyof typeof Settings.Type],
        ) => Effect.Effect<void, CantChange, CheckNeeds>;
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
    takes: `${new Intl.ListFormat("en-GB", { type: "disjunction" }).format(ModelProvider.literals)}, once the owner has connected it`,
    description:
      "Which of the owner's connected providers you think with, in every thread. Changing it shows the owner a card to confirm the switch, which tells them what it costs, and waits for their answer.",
    default: "",
    check: (provider) =>
      Effect.gen(function* () {
        const connected = yield* Effect.orDie(connectedProviders);

        if (Schema.is(ModelProvider)(provider) && !connected.includes(provider)) {
          return yield* new CantChange({
            why: `The owner hasn't connected their ${providers[provider].name}, so ask them to with settings__connect. Connected: ${connected.join(", ") || "none"}.`,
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
    takes: "low, medium, high, xhigh or max, or empty for the usual one for the model",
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
  "image_model.provider": {
    takes: `${ImageProvider.literals.join(" or ")}, once the owner has connected it`,
    description: "Which of the owner's connected providers generates images.",
    default: "",
    check: (provider) =>
      Effect.gen(function* () {
        const connected = yield* Effect.orDie(connectedImageProviders);

        if (Schema.is(ImageProvider)(provider) && !connected.includes(provider)) {
          return yield* new CantChange({
            why: `The owner hasn't connected their ${providers[provider].name}, so ask them to with settings__connect. Connected: ${connected.join(", ") || "none"}.`,
          });
        }
      }),
    clears: ["image_model.name"],
  },
  "image_model.name": {
    takes: "a model's name, as the provider calls it, or empty for the usual one",
    description: "Which of that provider's models generates images.",
    default: "",
    check: (name) =>
      Effect.gen(function* () {
        const current = yield* Effect.orDie(currentImageModel);

        if (typeof name !== "string" || name === "" || current === undefined) {
          return;
        }
        const listed = yield* listImageModels(current.provider);

        if (Option.isSome(listed) && !listed.value.some((model) => model.name === name)) {
          return yield* new CantChange({
            why: `There's no image model called ${name}. There are: ${listed.value.map((model) => model.name).join(", ")}.`,
          });
        }
      }),
  },
  "locale.time_zone": {
    takes: "a time zone's IANA name, like Europe/London, or empty for unknown",
    description:
      "The owner's time zone, which current_time gives the time in. Set it when they tell you where they are.",
    default: "",
    check: (zone) =>
      typeof zone === "string" && zone !== "" && Option.isNone(DateTime.zoneMakeNamed(zone))
        ? Effect.fail(new CantChange({ why: `There's no time zone called ${zone}.` }))
        : Effect.void,
  },
  "locale.language": {
    takes: "en for English, or zh-Hans for Simplified Chinese",
    description:
      "The language of Lumkin's own words around your messages, such as buttons, cards and notices, on its page, in its app, on Telegram and on WhatsApp. Set it when they ask for that. It doesn't change what language you answer in.",
    default: "en",
  },
  "search.enabled": {
    takes: "true or false",
    description: "Whether you may search the web, in every thread and group.",
    default: true,
  },
  "schedule.unasked": {
    takes: "true or false",
    description:
      "Whether you may look things over by yourself, without being asked: across their email, calendar and chats to tell them what they should know, in each group to help the people there, and after you reply in a group, for something of theirs worth asking them to share there. Turning it off stops all of that, along with the times you set to look again. To stop it in only one place, use schedule__list instead.",
    default: true,
  },
  "notifications.place": {
    takes: `${["app", ...ChannelProvider.literals].join(" or ")}, or empty for whichever private chat they wrote in last`,
    description:
      "Where the owner's own reminders, their scheduled work and anything you tell them unasked go, including what's already set up. Answers always go where they asked, and a group's reminders stay in the group.",
    default: "",
    check: (place) =>
      Effect.gen(function* () {
        if (place === "" || (yield* Effect.orDie(reachable)).some((chat) => chat.place === place)) {
          return;
        }

        return yield* new CantChange({
          why:
            place === "app"
              ? "The app can't notify them yet. They have to turn on notifications in the Lumkin app on their phone. If they built the app themselves, whoever runs this Lumkin also has to set them up once, with settings__connect."
              : `They can't be reached on ${String(place)}: it isn't connected, or they blocked you there.`,
        });
      }),
  },
  "releases.notify": {
    takes: "true or false",
    description:
      "Whether you look for new versions of yourself and show the owner a card that offers to update. Only the person who runs this server is ever shown one.",
    default: true,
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

const guess = Effect.fnUntraced(function* (key: Key, value: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  yield* sql`
    insert into settings (key, value, changed_at) values (${key}, ${JSON.stringify(value)}, ${now})
    on conflict (key) do nothing
  `;
});

export const ownersZone = Effect.map(
  readSettings(),
  (settings) => settings["locale.time_zone"] || "UTC",
);

export const guessTimeZone = Effect.fn("settings.guessTimeZone")(function* (zone: string) {
  const named = DateTime.zoneMakeNamed(zone);

  if (Option.isSome(named)) {
    yield* guess("locale.time_zone", named.value.id);
  }
});

export const guessLanguage = Effect.fn("settings.guessLanguage")(function* (language: Language) {
  yield* guess("locale.language", language);
});

const store = Effect.fnUntraced(function* (
  values: Partial<typeof Settings.Type>,
  clears: ReadonlyArray<Key> = [],
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      for (const [key, value] of Object.entries(values)) {
        yield* sql`
          insert into settings (key, value, changed_at) values (${key}, ${JSON.stringify(value)}, ${now})
          on conflict (key) do update set value = excluded.value, changed_at = excluded.changed_at
        `;
      }
      if (clears.length > 0) {
        yield* sql`delete from settings where ${sql.in("key", clears)}`;
      }
    }),
  );
  yield* Effect.flatMap(Updates, ({ send }) => send({ type: "settings-changed" }));
});

export const chooseModel = Effect.fn("settings.chooseModel")(function* ({
  provider,
  name,
  effort,
}: typeof MainModel.Type) {
  const connected = yield* Effect.orDie(connectedProviders);

  if (!connected.includes(provider)) {
    return yield* new CantChange({
      why: `The owner hasn't connected their ${providers[provider].name}.`,
    });
  }
  const { current, check } = yield* Models;
  const now = Option.getOrUndefined(yield* current);
  const other = effort === (effortFor(name, undefined) ?? null) ? null : effort;

  if (
    now?.provider !== provider ||
    now.name !== name ||
    now.effort !== effortFor(name, other ?? undefined)
  ) {
    yield* Effect.mapError(
      check(name, other ?? undefined, provider),
      (why) => new CantChange({ why }),
    );
  }
  yield* store({
    "model.provider": provider,
    "model.name": name,
    "model.reasoning_effort": other ?? "",
  });
});

export const chooseImageModel = Effect.fn("settings.chooseImageModel")(function* ({
  provider,
  name,
}: typeof ImageModel.Type) {
  if (!(yield* Effect.orDie(connectedImageProviders)).includes(provider)) {
    return yield* new CantChange({
      why: `The owner hasn't connected their ${providers[provider].name}.`,
    });
  }
  yield* store({ "image_model.provider": provider, "image_model.name": name });
});

export const updateSetting = Effect.fn("settings.change")(function* (key: string, value: unknown) {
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
  const before = (yield* readSettings())[setting];

  yield* store({ [setting]: given }, before === given ? [] : (settingsAbout[setting].clears ?? []));
  return given;
});
