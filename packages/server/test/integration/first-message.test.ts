import { expect, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { SqlClient } from "effect/sql";

import { Control } from "#control/control.ts";
import { updateSetting } from "#settings.ts";
import { claimThread } from "#thread/claims.ts";
import { readEvents } from "#thread/events.ts";
import { sendFirstMessage } from "#thread/first-message.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toListeners } from "#updates.ts";
import { inNewDataDirectory, main, nothing, ServerDatabase } from "./new-database.ts";
import { takeInputs } from "./queueing.ts";

const inMain = Effect.map(readEvents(main), (events) =>
  events.map((event) =>
    event.type === "sent" ? event.data.content.map(({ text }) => text).join("") : event.type,
  ),
);

const testLayer = Layer.mergeAll(inNewDataDirectory(ServerDatabase), toListeners, inProcess);

const recorded = Effect.gen(function* () {
  yield* takeInputs(yield* Effect.flatMap(claimThread(), Effect.fromOption));
});

it.live("says hello once, before anyone has written", () =>
  Effect.gen(function* () {
    yield* sendFirstMessage();
    yield* sendFirstMessage();
    yield* recorded;
    yield* sendFirstMessage();

    expect(yield* inMain).toEqual([
      [
        "Hi, I'm Lumkin.",
        "",
        "Here's what you can hand to me:",
        "",
        "- **Things to remember.** Tell me once, and I'll remind you when it matters.",
        "- **Things to find out.** I'll do the looking and come back with an answer.",
        "- **Plans to make.** Trips, weekends, dinners, whatever's only half decided.",
        `- **Your calendar and email.** Say "connect my calendar" or "connect my email", and I'll show you where to sign in. Then I can keep track of your days and find things in your inbox.`,
        "",
        "What's been on your mind lately? Give me one thing and I'll get started.",
      ].join("\n"),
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
    yield* recorded;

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
    expect(yield* claimThread()).toEqual(Option.none());
  }).pipe(Effect.provide(testLayer)),
);
