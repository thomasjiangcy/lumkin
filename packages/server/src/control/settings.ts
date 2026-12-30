import { Clock, Effect, Option, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { TranscriptionProblem, TranscriptionProvider } from "@lumkin/api/providers.ts";
import { ToldAboutBackups } from "#backups/told.ts";
import { FilesKept } from "#files/kept.ts";
import { AskedSetup } from "#nooks/groups.ts";
import { FoundRelease, ToldRelease } from "#releases/found.ts";
import { ToldAboutServer } from "#server-condition/told.ts";
import { UpdateRequest } from "#releases/request.ts";
import { Control } from "./control.ts";

type Values = {
  readonly "transcription.provider": typeof TranscriptionProvider.Type;
  readonly "transcription.problem": typeof TranscriptionProblem.Type;
  readonly "backup.told": ToldAboutBackups;
  readonly "backup.restored": number;
  readonly "server.told": ToldAboutServer;
  readonly "files.kept": FilesKept;
  readonly "update.request": UpdateRequest;
  readonly "release.found": FoundRelease;
  readonly "release.told": ToldRelease;
  readonly "nooks.asked": AskedSetup;
};

type Key = keyof Values;

const Settings: { readonly [K in Key]: Schema.Codec<Values[K], Schema.Json> } = {
  "transcription.provider": TranscriptionProvider,
  "transcription.problem": TranscriptionProblem,
  "backup.told": ToldAboutBackups,
  "backup.restored": Schema.Int,
  "server.told": ToldAboutServer,
  "files.kept": FilesKept,
  "update.request": UpdateRequest,
  "release.found": FoundRelease,
  "release.told": ToldRelease,
  "nooks.asked": AskedSetup,
};

const find = Effect.fnUntraced(function* (key: Key) {
  const control = yield* Control;

  return yield* SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ value: Schema.String }),
    execute: (key) => control`select value from settings where key = ${key}`,
  })(key);
});

export const sharedSetting = Effect.fn("sharedSettings.read")(function* <K extends Key>(key: K) {
  const decode = Schema.decodeEffect(Schema.fromJsonString(Settings[key]));

  return yield* Option.match(yield* find(key), {
    onNone: () => Effect.succeedNone,
    onSome: ({ value }) => Effect.asSome(decode(value)),
  });
});

export const setShared = Effect.fn("sharedSettings.set")(function* <K extends Key>(
  key: K,
  value: Values[K],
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
