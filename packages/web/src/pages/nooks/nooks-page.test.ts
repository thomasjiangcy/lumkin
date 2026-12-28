import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { uuid } from "#workbench/uuid.ts";
import { NooksPageNoDeps } from "./nooks-page.ts";

const none = Locator.text("No nooks yet. Ask Lumkin to make one.");

it.live("lists each nook by name, and says so when there are none", () =>
  Effect.gen(function* () {
    const nook = { about: "", scene: "reading", sharedBy: null, changedAt: 0 };
    const some = yield* HtmlScene.make(NooksPageNoDeps, {});

    some
      .expect(none)
      .toHaveCount(0)
      .loaded("nooks", [
        { ...nook, id: uuid(1), name: "Recipes" },
        { ...nook, id: uuid(2), name: "Plants", scene: "not drawn yet" },
        { ...nook, id: uuid(3), name: "Shopping", sharedBy: { name: "Noor" } },
      ])
      .expect(HtmlLocator.role("link", { name: "Recipes" }))
      .toHaveAttribute("href", `/nooks/${uuid(1)}`)
      .expect(HtmlLocator.role("link", { name: "Plants" }))
      .toHaveAttribute("href", `/nooks/${uuid(2)}`)
      .expect(Locator.text("From Noor"))
      .toHaveCount(1);

    const empty = yield* HtmlScene.make(NooksPageNoDeps, {});
    empty.loaded("nooks", []).expect(none).toHaveCount(1);

    const unanswered = yield* HtmlScene.make(NooksPageNoDeps, {});
    unanswered
      .loaded("nooks", null)
      .expect(none)
      .toHaveCount(0)
      .expect(Locator.text("Lumkin didn't answer. Try again in a moment."))
      .toHaveCount(1);
  }),
);
