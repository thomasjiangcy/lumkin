import { Case } from "@effect/ui/testing";
import { Effect, Layer, Stream } from "effect";

import type { LiveNook } from "@lumkin/api/nooks.ts";
import { uuid } from "#workbench/uuid.ts";
import { NookPageNoDeps } from "./nook-page.ts";
import { NookServer } from "./server.ts";

const props = { id: uuid(7), sealed: true, inApp: false };
const nook = { id: uuid(7), name: "Recipes", version: 1 };

const newer = {
  nook: { ...nook, version: 2 },
  shown: 1,
  times: 2,
  loaded: true,
  drawn: 0,
  settled: true,
  reloads: 0,
  inside: false,
};

const having = (found: typeof LiveNook.Type | null) =>
  Layer.succeed(NookServer, {
    find: () => Stream.concat(Stream.make(found), Stream.never),
    changes: () => Stream.never,
    call: () => Effect.succeed({ value: null }),
    broke: () => Effect.void,
  });

export const NookPageCases = Case.make(NookPageNoDeps, {
  newer: {
    props,
    model: newer,
    layer: having(nook),
  },
  "newer-in-app": { props: { ...props, inApp: true }, model: newer, layer: having(nook) },
  "long-name": {
    props,
    layer: having({ ...nook, name: "Everything we keep in the freezer in the garage" }),
  },
  gone: { props, layer: having(null) },
  "old-browser": { props: { ...props, sealed: false }, layer: having(nook) },
});
