import { Case } from "@effect/ui/testing";
import { Stream } from "effect";

import type { Nook } from "@lumkin/api/nooks.ts";
import { uuid } from "#workbench/uuid.ts";
import { ReadNooks } from "#queries/read-nooks.ts";
import { NooksPageNoDeps } from "./nooks-page.ts";

const having = (
  ...nooks: ReadonlyArray<readonly [name: string, scene: string, sharedBy?: string | null]>
) =>
  ReadNooks.toLayer(() =>
    Stream.concat(
      Stream.make(
        nooks.map(([name, scene, sharedBy], index): typeof Nook.Type => ({
          id: uuid(index + 1),
          name,
          about: "",
          scene,
          sharedBy: sharedBy === undefined ? null : { name: sharedBy },
          changedAt: 0,
        })),
      ),
      Stream.never,
    ),
  );

const props = {};

export const NooksPageCases = Case.make(NooksPageNoDeps, {
  none: { props, layer: having() },
  one: { props, layer: having(["Recipes", "reading"]) },
  many: {
    props,
    layer: having(
      ["Recipes", "reading"],
      ["Plants", "watering"],
      ["Spare keys", "keys"],
      ["Records", "music"],
      ["Trips", "photos"],
      ["Star charts", "stars"],
      ["Odds and ends", "resting"],
      ["Something newer", "juggling"],
    ),
  },
  shared: {
    props,
    layer: having(
      ["Recipes", "reading"],
      ["Shopping", "resting", "Noor"],
      ["Things we want to do before the end of the summer", "photos", "Bartholomew-James"],
      ["Plants", "watering", null],
    ),
  },
  "long-names": {
    props,
    layer: having(
      ["Things we want to do with the children before the end of the summer holidays", "photos"],
      ["Donaudampfschifffahrtsgesellschaftskapitän", "keys"],
      ["家里所有植物的浇水和施肥记录", "watering"],
    ),
  },
});
