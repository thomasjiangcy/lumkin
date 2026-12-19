import { Case } from "@effect/ui/testing";
import { Layer, Stream } from "effect";

import type { Ask } from "@lumkin/api";
import { statuses } from "#workbench/statuses.ts";
import { ReadAsk } from "#queries/read-ask.ts";
import { AskPageNoDeps } from "./ask-page.ts";

const props = { id: 7, origin: "https://lumkin.example" };

const showing = (ask: typeof Ask.Type | null) =>
  Layer.merge(
    ReadAsk.toLayer(() =>
      Stream.concat(
        Stream.make(ask === null ? null : { thread: 3, asks: [ask] as const }),
        Stream.never,
      ),
    ),
    statuses(),
  );

export const AskPageCases = Case.make(AskPageNoDeps, {
  search: { props, layer: showing({ toolCallId: "call_1", kind: "search" }) },
  google: {
    props,
    layer: showing({
      toolCallId: "call_1",
      kind: "google",
    }),
  },
  model: { props, layer: showing({ toolCallId: "call_1", kind: "model" }) },
  switch: {
    props,
    layer: showing({
      toolCallId: "call_1",
      kind: "switch-model",
      question: "Switch to your Claude plan?",
      cost: "Each thread's next reply reads it without the cache, which uses more of your plan.",
    }),
  },
  telegram: {
    props,
    layer: showing({ toolCallId: "call_1", kind: "telegram" }),
  },
  done: { props, model: { seen: true }, layer: showing(null) },
  "already-answered": { props, layer: showing(null) },
});
