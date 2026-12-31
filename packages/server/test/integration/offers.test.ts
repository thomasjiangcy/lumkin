import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Clock, Duration, Effect, Layer } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { SqlClient } from "effect/sql";

import { groupOf, updateGroupSetting } from "#external/group-settings.ts";
import { type Audience, threadFor } from "#external/threads.ts";
import * as LocalFiles from "#files/local.ts";
import { Member } from "#member/member.ts";
import { addNook } from "#nooks/nooks.ts";
import { recordOffers } from "#offers/made.ts";
import { offerableIn } from "#offers/offerable.ts";
import { readEvents } from "#thread/events.ts";
import { toWorkers } from "#thread/stops.ts";
import { mainThread } from "#thread/threads.ts";
import { inProcess } from "#thread/wakeup.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { toListeners } from "#updates.ts";
import { Workers } from "#workers.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { ConnectedToEmulator, startEmulator } from "./emulator.ts";
import { inNewDataDirectory, NewWorkspace, ServerDatabase } from "./new-database.ts";
import { offersIn } from "./offers-in.ts";
import { ServerForOne } from "./one-person.ts";
import { soon } from "./waiting.ts";

const Lumkin = (url: string) =>
  SignedInAsOwner.pipe(
    Layer.provideMerge(
      Layer.merge(ServerForOne, Workers).pipe(
        Layer.provideMerge(NodeHttpServer.layerTest),
        Layer.provide([ConnectedToEmulator(url), NewWorkspace, inProcess, toListeners, toWorkers]),
        Layer.provideMerge(
          inNewDataDirectory(Layer.mergeAll(ServerDatabase, LocalOutputs.layer, LocalFiles.layer)),
        ),
      ),
    ),
  );

const says = Effect.fnUntraced(function* (threadId: string, text: string) {
  const turns = Effect.map(
    readEvents(threadId),
    (events) => events.filter(({ type }) => type === "turn-finished").length,
  );
  const before = yield* turns;

  yield* HttpClientRequest.post(`/threads/${threadId}/messages`).pipe(
    HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text }] }),
    HttpClient.execute,
  );
  yield* turns.pipe(
    Effect.filterOrFail((after) => after > before),
    soon,
  );

  return offersIn(
    (yield* readEvents(threadId)).flatMap((event) =>
      event.type === "instructions" ? [event.data] : [],
    ),
  );
});

const inChat = (chat: string, audience: Audience) =>
  Effect.map(threadFor("telegram", chat, audience), ({ threadId }) => threadId);

const setUp = Effect.fnUntraced(function* (threadId: string, madeBy: string, trigger: object) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`insert into automations ${sql.insert({
    id: crypto.randomUUID(),
    thread_id: threadId,
    name: "The week",
    instructions: "Send the week.",
    read_only: madeBy === "lumkin" ? 1 : 0,
    trigger: JSON.stringify(trigger),
    made_by: madeBy,
    enabled_at: 0,
    created_at: 0,
    changed_at: 0,
  })}`;
});

const everyWeek = { kind: "repeat", start: "2026-12-27T20:30", rule: "FREQ=WEEKLY" };

const rules = [{ id: "done", reply: [{ type: "text", text: "Done." }] }];

it.live("offers what isn't used yet, and never the same thing twice in any private chat", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(rules);

    yield* Effect.gen(function* () {
      const main = yield* mainThread();

      expect(yield* says(main, "Hi.")).toEqual({
        email: [],
        calendar: [],
        phone: [],
        schedule: [],
        nook: [],
        backups: [],
      });

      yield* recordOffers(main, [{ offer: "email", about: "the school's emails" }]);
      yield* recordOffers(yield* inChat("42", "private"), [
        { offer: "nook", about: "the suite costs" },
      ]);
      yield* recordOffers(yield* inChat("-100", "shared"), [
        { offer: "schedule", about: "who's cooking" },
      ]);
      expect(yield* says(main, "Hi again.")).toEqual({
        calendar: [],
        phone: [],
        schedule: [],
        nook: ["the suite costs"],
        backups: [],
      });
    }).pipe(Effect.provide(Lumkin(url)));
  }).pipe(Effect.scoped),
);

it.live("offers again after two weeks, unless they turned it down", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(rules);

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const main = yield* mainThread();
      const daysAgo = (days: number) =>
        Effect.flatMap(
          Clock.currentTimeMillis,
          (now) =>
            sql`update offers set created_at = ${now - Duration.toMillis(Duration.days(days))}`,
        );

      yield* recordOffers(main, [
        { offer: "email", about: "the school's emails", answer: "no" },
        { offer: "calendar", about: "their week" },
        { offer: "phone", about: "late changes", answer: "yes" },
        { offer: "nook", about: "the suite costs", answer: "no" },
        { offer: "nook", about: "the runs" },
      ]);
      yield* daysAgo(13);
      const early = yield* says(main, "Hi.");
      expect(early).not.toHaveProperty("email");
      expect(early).not.toHaveProperty("calendar");
      expect(early).not.toHaveProperty("phone");
      expect(early["nook"]).toHaveLength(2);

      yield* daysAgo(15);
      const later = yield* says(main, "Hi again.");
      expect(later).not.toHaveProperty("email");
      expect(later).toHaveProperty("calendar", []);
      expect(later).toHaveProperty("phone", []);
      expect(later).toHaveProperty("nook", ["the suite costs"]);
    }).pipe(Effect.provide(Lumkin(url)));
  }).pipe(Effect.scoped),
);

it.live("knows they already have it work at set times once they've set that up themselves", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(rules);

    yield* Effect.gen(function* () {
      const main = yield* mainThread();

      yield* setUp(main, "lumkin", everyWeek);
      yield* setUp(main, "owner", { kind: "time", start: 0 });
      expect(yield* says(main, "Hi.")).toHaveProperty("schedule", []);

      yield* setUp(main, "owner", everyWeek);
      expect(yield* says(main, "Hi.")).toHaveProperty("schedule", { used: true, offeredFor: [] });
    }).pipe(Effect.provide(Lumkin(url)));
  }).pipe(Effect.scoped),
);

it.live("still offers a nook for something new once they have one, but not in its own looks", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(rules);

    yield* Effect.gen(function* () {
      const main = yield* mainThread();
      const { id: ownerId } = yield* Member;

      yield* addNook({
        ownerId,
        name: "Recipes",
        identifier: "recipes",
        about: "The family's recipes",
        scene: "kitchen",
      });
      yield* recordOffers(main, [
        { offer: "nook", about: "the suite costs" },
        { offer: "email", about: "the school's emails" },
      ]);

      const shown = yield* says(main, "Hi.");

      expect(shown).toHaveProperty("nook", { used: true, offeredFor: ["the suite costs"] });
      expect(shown).not.toHaveProperty("email");
      expect((yield* offerableIn(main, "automation")).map(({ offer }) => offer)).not.toContain(
        "nook",
      );
    }).pipe(Effect.provide(Lumkin(url)));
  }).pipe(Effect.scoped),
);

it.live("offers a group only what's for the group, until it has chosen", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(rules);

    yield* Effect.gen(function* () {
      const main = yield* mainThread();
      const family = yield* inChat("-100", "shared");
      const friends = yield* inChat("-200", "shared");

      yield* recordOffers(main, [{ offer: "schedule", about: "the week ahead" }]);
      yield* setUp(main, "owner", everyWeek);
      expect(yield* says(family, "Hi.")).toEqual({ ambient_mode: [], schedule: [] });

      yield* recordOffers(friends, [{ offer: "ambient_mode", about: "recipe questions" }]);
      expect(yield* says(friends, "Hi.")).toEqual({ schedule: [] });

      const group = yield* Effect.flatMap(groupOf(family), Effect.fromOption);

      yield* updateGroupSetting(group, "group.ambient_mode", false);
      yield* setUp(family, "owner", everyWeek);
      expect(yield* says(family, "Hi.")).toEqual({ schedule: { used: true, offeredFor: [] } });
      expect(yield* says(friends, "Hi again.")).toEqual({ schedule: [] });
    }).pipe(Effect.provide(Lumkin(url)));
  }).pipe(Effect.scoped),
);
