import { Case } from "@effect/ui/testing";
import { Layer, Stream } from "effect";
import { FetchHttpClient } from "effect/http";

import type { Ask } from "@lumkin/api";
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
    FetchHttpClient.layer,
  );

export const AskPageCases = Case.make(AskPageNoDeps, {
  search: { props, layer: showing({ toolCallId: "call_1", kind: "search", ranOut: false }) },
  google: {
    props,
    layer: showing({
      toolCallId: "call_1",
      kind: "google",
      clientSaved: true,
      adding: false,
    }),
  },
  model: { props, layer: showing({ toolCallId: "call_1", kind: "model" }) },
  switch: {
    props,
    layer: showing({
      toolCallId: "call_1",
      kind: "switch-model",
      to: { provider: "claude_plan", name: null },
    }),
  },
  telegram: {
    props,
    layer: showing({ toolCallId: "call_1", kind: "telegram", bot: null, paired: false }),
  },
  done: { props, model: { seen: true }, layer: showing(null) },
  "already-answered": { props, layer: showing(null) },
});
