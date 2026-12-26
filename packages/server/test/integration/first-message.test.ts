import { expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { Control } from "#control/control.ts";
import { updateSetting } from "#settings.ts";
import { readEvents } from "#thread/events.ts";
import { sendFirstMessage } from "#thread/first-message.ts";
import { toListeners } from "#updates.ts";
import { inNewDataDirectory, main, nothing, ServerDatabase } from "./new-database.ts";

const inMain = Effect.map(readEvents(main), (events) =>
  events.map((event) =>
    event.type === "sent" ? event.data.content.map(({ text }) => text).join("") : event.type,
  ),
);

const testLayer = Layer.merge(inNewDataDirectory(ServerDatabase), toListeners);

it.live("says hello once, before anyone has written", () =>
  Effect.gen(function* () {
    yield* sendFirstMessage();
    yield* sendFirstMessage();

    expect(yield* inMain).toEqual([
      "Hi, I'm Lumkin.\n\nI can remember things for you, find things out, and help keep your days in order.\n\nShall we start with your week?",
      "turn-finished",
    ]);
  }).pipe(Effect.provide(testLayer)),
);

it.live("says hello by name, in the owner's language", () =>
  Effect.gen(function* () {
    const control = yield* Control;

    yield* updateSetting("locale.language", "zh-Hans");
    yield* control`update members set name = 'Ana'`;
    yield* sendFirstMessage();

    expect((yield* inMain)[0]).toMatch(/^Ana，你好，我是 Lumkin。/);
  }).pipe(Effect.provide(testLayer)),
);

it.live("says nothing once people have been writing", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`insert into events (id, thread_id, type, data, created_at)
      values (${nothing}, ${main}, 'turn-finished', '{"reason":"done"}', 0)`;
    yield* sendFirstMessage();

    expect(yield* inMain).toEqual(["turn-finished"]);
  }).pipe(Effect.provide(testLayer)),
);
