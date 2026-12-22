import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Component } from "@effect/ui";
import { Effect } from "effect";
import { uuid } from "#workbench/uuid.ts";

import { ReadAgain, ToolOutput } from "./tool-output.ts";

const props = { thread: "main" as const, eventId: uuid(3) };

it.live("shows what a tool gave back once it's here", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ToolOutput, props);

    scene
      .expect(Locator.text("Loading"))
      .toHaveCount(1)
      .loaded("output", { content: [{ type: "text", text: "trip.md" }] })
      .expect(Locator.text("trip.md"))
      .toHaveCount(1)
      .expect(Locator.text("Loading"))
      .toBeAbsent();
  }),
);

it.live("says when the output didn't load, and reads it again when asked", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ToolOutput, props);

    scene
      .loadFailed("output", { _tag: "Unavailable" })
      .click(HtmlLocator.role("button", { name: "Try again" }))
      .expectExact(ReadAgain.make(props))
      .resolve(ReadAgain, Component.noop)
      .loaded("output", { content: [{ type: "text", text: "trip.md" }] })
      .expect(Locator.text("trip.md"))
      .toHaveCount(1);
  }),
);
