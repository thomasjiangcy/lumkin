import { Case } from "@effect/ui/testing";
import { Layer, Stream } from "effect";
import { FetchHttpClient } from "effect/http";

import { ReadThread } from "#queries/read-thread.ts";
import { ThreadPage } from "./thread-page.ts";

const props = { now: Date.UTC(2026, 10, 30, 23, 15), timeZone: "Asia/Tokyo", enterSends: true };
const layer = Layer.merge(
  ReadThread.toLayer(() =>
    Stream.make({
      events: [],
      waiting: [],
      asks: [],
      connections: { model: { connected: true }, search: { connected: false } },
      connected: true,
    }),
  ),
  FetchHttpClient.layer,
);

// Each is at /__workbench/ThreadPage/<key> while `pnpm workbench` runs.
export const ThreadPageCases = Case.make(ThreadPage, { main: { props, layer } });
