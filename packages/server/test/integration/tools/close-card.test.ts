import { expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";

import { allOpenAsks, openAsk } from "#thread/asks.ts";
import { inProcess } from "#thread/wakeup.ts";
import { closeCard } from "#tools/close-card.ts";
import { toListeners } from "#updates.ts";
import { main, NewDatabase, side } from "../new-database.ts";

const context = { threadId: main, callId: "call_0" };
const closing = (card?: string) =>
  closeCard.run(card === undefined ? {} : { card }, context).pipe(
    Effect.map((content) => JSON.stringify(content)),
    Effect.catchTag("ToolFailed", ({ message }) => Effect.succeed(message)),
  );

it.live("asks which card to close when more than one is open, in any thread", () =>
  Effect.gen(function* () {
    expect(yield* closing()).toBe("No cards are open.");

    yield* openAsk(main, "call_1", { kind: "invite", name: "Ana", message: "For Ana." });
    yield* openAsk(side, "call_2", { kind: "google" });

    const [invite, google] = (yield* allOpenAsks()).map(({ ask }) => ask);
    const choice = [
      "Say which card. Open now:",
      `{"id":"${invite?.id}","kind":"invite","name":"Ana"}`,
      `{"id":"${google?.id}","kind":"google"}`,
    ].join("\n");

    expect(yield* closing()).toBe(choice);
    expect(yield* closing("nothing")).toBe(choice);

    yield* closing(google?.id);
    expect((yield* allOpenAsks()).map(({ thread }) => thread)).toEqual([main]);

    yield* closing();
    expect(yield* allOpenAsks()).toEqual([]);

    yield* openAsk(side, "call_3", { kind: "google" });
    expect(yield* openAsk(side, "call_4", { kind: "google", message: "Again?" })).toBe(false);
    expect(yield* closing()).toMatch(/^Say which card\./);
    expect(yield* allOpenAsks()).toHaveLength(1);
  }).pipe(Effect.provide(Layer.mergeAll(NewDatabase, inProcess, toListeners))),
);
